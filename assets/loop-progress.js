// Isolate the optional local status file from the plan (file:// cannot fetch JSON).
function watchLoopProgress(key, update, unavailable) {
  if (!key || !/^[a-f0-9]{64}$/.test(key)) return;
  const offline = location.protocol === 'file:';
  if (!offline && !['localhost','127.0.0.1','[::1]'].includes(location.hostname)) return;
  const route = !offline && location.pathname === '/document' ? '/document/loop-progress' : './task.loop.html';
  let frame, timer, previous, live = false;
  function poll() {
    clearTimeout(timer);
    if (frame && !document.hidden) {
      unavailable(live);
      previous = null;
    }
    frame?.remove();
    frame = null;
    if (document.hidden) return;
    frame = document.createElement('iframe');
    frame.hidden = true;
    frame.title = '读取本地交付进度';
    frame.sandbox = 'allow-scripts';
    frame.referrerPolicy = 'no-referrer';
    frame.src = route + '?v=' + Date.now();
    document.body.append(frame);
    timer = setTimeout(poll, live ? 5000 : 15000);
  }
  window.addEventListener('message', event => {
    if (!frame || event.source !== frame.contentWindow || event.origin !== 'null') return;
    const data = event.data;
    if (data?.key !== key || !Array.isArray(data.work) || !Array.isArray(data.checks) ||
        !Number.isFinite(Date.parse(data.updated))) return;
    frame.remove();
    frame = null;
    live = true;
    if (previous !== data.updated) {
      update(data);
      previous = data.updated;
    }
    clearTimeout(timer);
    timer = setTimeout(poll, 5000);
  });
  document.addEventListener('visibilitychange', poll);
  window.addEventListener('pageshow', e => { if (e.persisted) poll(); });
  poll();
}
