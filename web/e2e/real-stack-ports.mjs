/** Fixed loopback ports of the real-stack journeys (web/e2e/real-stack.mjs). */
const agentPort = Number(process.env.REAL_STACK_AGENT_PORT ?? 18870);
const readyPort = Number(process.env.REAL_STACK_READY_PORT ?? 18871);
const modelPort = Number(process.env.REAL_STACK_MODEL_PORT ?? 18872);
// clio-core binds a small block starting here.
const corePort = Number(process.env.REAL_STACK_CORE_PORT ?? 19410);
const uiPort = Number(process.env.REAL_STACK_UI_PORT ?? 4173);

export const REAL_STACK = {
  agentPort,
  readyPort,
  modelPort,
  corePort,
  uiPort,
  /** What the agent asks every caller for; the journeys' requests and pages carry it. */
  agentKey: 'real-stack-access-key',
  agentUrl: `http://127.0.0.1:${agentPort}`,
  modelUrl: `http://127.0.0.1:${modelPort}`,
  readyUrl: `http://127.0.0.1:${readyPort}/ready`,
  uiOrigins: [`http://127.0.0.1:${uiPort}`, `http://localhost:${uiPort}`],
};
