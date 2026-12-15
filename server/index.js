import { createSynchroServer, DEFAULT_PORT } from './server.js';

const server = createSynchroServer();

server
    .start()
    .then(({ port, lanIp }) => {
        console.log('');
        console.log('  同步放映厅 · 中心服务器已启动');
        console.log(`  本机访问：http://localhost:${port}`);
        console.log(`  局域网访问：http://${lanIp || 'localhost'}:${port}`);
        console.log(`  端口：${port}（默认 ${DEFAULT_PORT}）`);
        console.log('  提示：其他设备需要与这台电脑处于同一局域网，并允许防火墙放行该端口。');
        console.log('');
    })
    .catch((error) => {
        if (error?.code === 'EADDRINUSE') {
            console.error(`端口 ${DEFAULT_PORT} 已被占用，请关闭占用该端口的程序后重试。`);
        } else {
            console.error('服务器启动失败：', error);
        }
        process.exit(1);
    });

let stopping = false;
async function shutdown(signal) {
    if (stopping) return;
    stopping = true;
    console.log(`\n收到 ${signal}，正在关闭中心服务器…`);
    try {
        await server.stop();
    } catch (error) {
        console.error('关闭服务器时出现问题：', error);
    }
    process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
