import { agentCommand } from '../vendor/grow-loop/src/agents.mjs';
try {
  console.log(JSON.stringify(await agentCommand(process.argv.slice(2)), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
