import { createBridgeApp } from './app';

// Infer only the public Hono routes so the emitted declaration is independent of server internals.
function _rpcRoutes() {
  return createBridgeApp().rpc;
}

export type BridgeRpcType = ReturnType<typeof _rpcRoutes>;
