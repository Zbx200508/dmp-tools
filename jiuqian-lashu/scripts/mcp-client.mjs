import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const server = process.env.JIUQIAN_MCP_SERVER || 'jiuqian-lashu-mcp';

export async function openJiuqian(cwd) {
  const child = spawn('codex', ['app-server', '--listen', 'stdio://'], {
    cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  });
  let nextId = 1;
  const pending = new Map();
  const reader = createInterface({ input: child.stdout });
  child.stderr.resume();
  const fail = (error) => {
    for (const job of pending.values()) {
      clearTimeout(job.timer);
      job.reject(error);
    }
    pending.clear();
  };
  child.on('error', fail);
  child.on('exit', (code) => fail(new Error(`Codex app-server exited (${code})`)));
  reader.on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.method) {
      if (message.id !== undefined) {
        child.stdin.write(`${JSON.stringify({ id: message.id, error: { code: -32601, message: 'Unexpected server request' } })}\n`);
      }
      return;
    }
    const job = pending.get(message.id);
    if (!job) return;
    pending.delete(message.id);
    clearTimeout(job.timer);
    if (message.error) job.reject(new Error(message.error.message));
    else job.resolve(message.result);
  });
  function rpc(method, params) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`RPC timeout: ${method}`));
      }, 95_000);
      pending.set(id, { timer, resolve, reject });
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`, (error) => {
        if (error) fail(error);
      });
    });
  }
  const close = () => {
    reader.close();
    child.stdin.end();
    child.kill();
  };
  try {
    await rpc('initialize', { clientInfo: { name: 'jiuqian_local_queue', title: 'Jiuqian local queue', version: '1.0.0' }, capabilities: null });
    child.stdin.write('{"method":"initialized"}\n');
    const { thread } = await rpc('thread/start', { cwd, ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only' });
    const inventory = await rpc('mcpServerStatus/list', { threadId: thread.id, serverName: server });
    const registration = inventory.data.find((entry) => entry.name === server);
    const names = Object.keys(registration?.tools ?? {});
    if (!names.length) throw new Error('Configured Jiuqian MCP has no tools. Check its OAuth connection.');
    return {
      async call(action, args) {
        const tool = names.find((name) => name.endsWith(`auto_bridge_${action}`));
        if (!tool) throw new Error(`Jiuqian MCP tool missing: ${action}`);
        const result = await rpc('mcpServer/tool/call', { threadId: thread.id, server, tool, arguments: args });
        const payload = result.content?.find((entry) => entry.type === 'text')?.text;
        if (result.isError) throw new Error(payload ?? 'Jiuqian MCP error');
        return payload ? JSON.parse(payload) : result.structuredContent;
      },
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
