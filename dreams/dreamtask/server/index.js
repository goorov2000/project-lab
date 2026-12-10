import { createApp } from './http.js'

const port = Number(process.env.PORT ?? 4371)
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error('PORT должен быть целым числом от 1 до 65535')
}

const server = createApp({ databasePath: process.env.DATABASE_PATH })
server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? 'Порт ' + port + ' уже занят. Задайте свободный PORT.' : error)
  process.exitCode = 1
})
server.listen(port, '127.0.0.1', () => console.log('DreamTask открыт по адресу http://127.0.0.1:' + port))
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close())
}
