import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

async function serverAddress(server) {
  const output = createInterface({ input: server.stdout });
  let timer;
  try {
    const [line] = await Promise.race([
      once(output, 'line'),
      once(server, 'exit').then(([code, signal]) => {
        throw Error('Сервер завершился до запуска игры: ' + (signal ?? code));
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Сервер не сообщил адрес игры за 10 секунд')), 10000);
      })
    ]);
    const address = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (!address) throw Error('Сервер не сообщил адрес игры: ' + line);
    return address;
  } finally {
    clearTimeout(timer);
    output.close();
  }
}

export async function withGame(check) {
  const server = spawn(process.execPath, [fileURLToPath(new URL('../../server.mjs', import.meta.url))], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  let browser;
  try {
    const address = await serverAddress(server);
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
    await check(browser, address);
  } finally {
    try {
      await browser?.close();
    } finally {
      server.kill();
    }
  }
}
