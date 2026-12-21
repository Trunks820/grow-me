import { createHash, randomUUID } from 'node:crypto';
import { InputError } from './model.mjs';
import { reviewComparison } from '../assets/presentation.mjs';
import { defaultRedactor } from '../vendor/grow-loop/src/redact.mjs';
import { DEFAULT_MODEL } from '../vendor/grow-loop/src/adapters/base.mjs';

import { agents, canCheckGaps, discoveryKinds, isDiscoveryId } from '../assets/agent-catalog.mjs';
const tools = agents.filter(a => a.kind).map(a => a.tool);
const hosts = agents.map(a => a.tool);
const validModel = label => typeof label === 'string' &&
  /^[a-zA-Z0-9][a-zA-Z0-9._:+/-]{0,95}$/.test(label) && defaultRedactor.redactString(label) === label;
const check = (ok, message = '选择已变化，请刷新后再试。') => {
  if (!ok) throw new InputError(message, 409);
};

export const requestKey = session => createHash('sha256').update('grow-me/' + session).digest('hex').slice(0, 24);

const levels = ['none','minimal','low','medium','high','xhigh','max','ultra'];
function effortMenu(tool, models, raw) {
  if (!Array.isArray(raw) || !['codex','claude','agy'].includes(tool)) return [];
  const rows = raw.slice(0,20).flatMap(row => {
    if (!Array.isArray(row?.levels) || !(tool === 'codex' ? models.includes(row.model) : row.model === '*')) return [];
    const values = levels.filter(value => row.levels.includes(value));
    return values.length ? [{model:row.model, levels:values}] : [];
  });
  if (tool === 'codex' && models.length && models.every(m => rows.some(r => r.model === m))) {
    const common = levels.filter(value => rows.every(r => r.levels.includes(value)));
    if (common.length) rows.push({model:DEFAULT_MODEL, levels:common});
  }
  return rows;
}

// Only session-bound preferences may travel with the task. Never export a command or a path.
export function reviewPreference(choice, session) {
  if (!choice?.remember || choice.stage !== 'reviewed' || choice.tool === choice.host ||
      reviewComparison(choice.hostModel, choice.model) === 'same_label') return null;
  return {
    request: requestKey(session), host: choice.host, tool: choice.tool, model: choice.model,
    ...(choice.effort && { effort: choice.effort }),
    fingerprint: choice.fingerprint, ...(choice.hostModel && { host_model: choice.hostModel })
  };
}

export function changeReviewer(current, data, fromHost) {
  const { stage, ticket, host } = current;
  check(data.ticket === ticket);
  const next = { ticket: randomUUID(), hostModel: current.hostModel };
  if (!fromHost) {
    // Re-detecting tools keeps the assistant the user confirmed; only rehost asks again.
    if (data.action === 'refresh') {
      check(['pick', 'ready', 'chosen'].includes(stage));
      return { ...next, stage: 'discover', explicitHost: current.explicitHost };
    }
    if (data.action === 'rehost') {
      check(stage === 'pick' && current.explicitHost);
      return { ...next, stage: 'discover' };
    }
    if (data.action === 'host') {
      check(stage === 'pick' && !host && (hosts.includes(data.host) || current.discovered?.includes(data.host)));
      return { ...next, stage: 'discover', explicitHost: data.host };
    }
    check(data.action === 'choose' && stage === 'pick' && host);
    check(current.options.some(o => o.tool === data.tool && o.ready), '请选择已登录且支持只读审查的工具。');
    // An empty model keeps the reviewer's own default; the call then omits --model.
    const model = data.model === '' ? DEFAULT_MODEL : data.model;
    check(validModel(model), '模型名只能用字母、数字和 ._:+/-，或留空用默认模型。');
    const gapOnly = data.tool === host || reviewComparison(current.hostModel, model) === 'same_label';
    const effort = data.effort ?? '';
    const menu = current.options.find(o => o.tool === data.tool)?.efforts;
    check(effort === '' || menu?.some(r => (r.model === '*' || r.model === model) && r.levels.includes(effort)),
      '当前模型未提供这个思考强度，请重新选择。');
    return {
      ...next, stage: 'chosen', host, tool: data.tool, model,
      ...(effort && { effort }),
      remember: !gapOnly && data.remember === true, explicitHost: current.explicitHost
    };
  }
  if (data.action === 'catalog') {
    check(['discover', 'chosen', 'ready'].includes(stage));
    const discovered = [...new Set((Array.isArray(data.discovered) ? data.discovered : [])
      .filter(id => isDiscoveryId(id) && !hosts.includes(id) && defaultRedactor.redactString(id) === id))].slice(0, 48);
    check((data.host === null || hosts.includes(data.host) || discovered.includes(data.host)) && Array.isArray(data.options) &&
      (!data.hostModel || validModel(data.hostModel)));
    const options = [...tools, ...discovered].flatMap(tool => {
      const o = data.options.find(entry => entry?.tool === tool);
      if (!o || !data.host) return [];
      if (tool === data.host && (!canCheckGaps(tool) || o.detection || o.readOnly !== true)) return [];
      if (discovered.includes(tool)) {
        // Untrusted local metadata is for display only, even if it claims a login or a model.
        if (o.acp === true && !o.detection && o.readOnly === true) {
          return [{ tool, acp: true, readOnly: true, ready: true, models: [] }];
        }
        if (!discoveryKinds.includes(o.detection)) return [];
        return [{ tool, detection: o.detection, readOnly: false, ready: false, models: [] }];
      }
      const detection = ['desktop', 'alias', 'path'].includes(o.detection) ? o.detection : undefined;
      const readOnly = !detection && canCheckGaps(tool) && o.readOnly === true;
      // A menu for the picker, never proof that the account can use a model.
      const models = Array.isArray(o.models) ? o.models.filter(validModel).slice(0, 20) : [];
      const onUse = readOnly && o.onUse === true;
      const efforts = readOnly ? effortMenu(tool, models, o.efforts) : [];
      const needsKey = tool === 'dsh' && o.needsKey === true;
      return [{ tool, ...(detection && { detection }), readOnly, ready: readOnly && !needsKey && (onUse || o.authorized === true),
        ...(needsKey && { needsKey: true }),
        ...(onUse && { onUse: true }), ...(efforts.length && { efforts }), models }];
    });
    return { ...next, stage: 'pick', host: data.host, hostModel: data.hostModel, options, discovered, explicitHost: current.explicitHost,
      invalidated: stage !== 'discover' };
  }
  if (data.action === 'ready') {
    check(stage === 'chosen' && typeof data.fingerprint === 'string' && /^[a-f0-9]{64}$/.test(data.fingerprint));
    return { ...current, ...next, stage: 'ready', fingerprint: data.fingerprint };
  }
  if (data.action === 'begin') {
    check(stage === 'ready');
    return { ...current, ...next, stage: 'running' };
  }
  if (stage === 'running' && data.action === 'failed') {
    const reason = ['cli_auth', 'cli_quota', 'cli_timeout', 'cli_permission', 'cli_version', 'cli_changed'].includes(data.reason)
      ? data.reason : 'cli_failed';
    return { ...current, ...next, stage: 'failed', reason };
  }
  check(stage === 'running' && data.action === 'reviewed');
  return { ...current, ...next, stage: 'reviewed' };
}
