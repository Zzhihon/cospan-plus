import net from 'node:net';

const PROBE_HOSTS = {
  agy: 'daily-cloudcode-pa.googleapis.com',
  codex: 'chatgpt.com',
  claude: 'api.anthropic.com',
  dsh: 'api.deepseek.com',
  grok: 'cli-chat-proxy.grok.com',
};
const PROBE_TIMEOUT_MS = 4000;

function loopbackProxy(env) {
  const raw = env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy;
  try {
    const url = new URL(raw);
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    return local && url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

function connectStatus(proxy, host) {
  return new Promise((resolve) => {
    const socket = net.connect(Number(proxy.port || 80), proxy.hostname.replace(/^\[|\]$/gu, ''));
    const finish = (value) => {
      clearTimeout(deadline);
      socket.destroy();
      resolve(value);
    };
    const deadline = setTimeout(() => finish(null), PROBE_TIMEOUT_MS);
    socket.once('error', () => finish('unreachable'));
    socket.once('close', () => finish('closed'));
    socket.once('connect', () =>
      socket.write(`CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\n\r\n`)
    );
    socket.once('data', (chunk) => {
      finish(/^HTTP\/1\.\d (\d{3})/u.exec(chunk.toString('latin1'))?.[1] || null);
    });
  });
}

/**
 * Explain a connection failure caused by an inherited local proxy. Some launchers give a session
 * a private proxy that refuses processes outside it, which includes every background job.
 */
export async function explainProxyRefusal(targetId, env) {
  const proxy = loopbackProxy(env);
  const host = PROBE_HOSTS[targetId];
  if (!proxy || !host) return null;
  const status = await connectStatus(proxy, host);
  if (status === null || status === '200' || status === '407') return null;
  const outcomes = { unreachable: 'is not reachable', closed: 'closed the connection' };
  const outcome = outcomes[status] || `answered ${status}`;
  return (
    `Cause: the proxy inherited from the calling session (${proxy.host}) ${outcome} for this ` +
    'background job. Give the target its own proxy in ~/.cospan/config.json, for example ' +
    `{"defaults":{"${targetId}":{"env":{"HTTPS_PROXY":"http://127.0.0.1:<port>"}}}} ` +
    '(null removes a variable).'
  );
}
