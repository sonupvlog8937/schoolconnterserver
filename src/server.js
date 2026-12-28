const http = require('http');
const env = require('./config/env');
const { connectDB, ensureAllIndexes, disconnectDB } = require('./config/db');
const app = require('./app');
const { initSockets } = require('./sockets');
const { startScheduler } = require('./jobs/scheduler');
const { seedDatabase } = require('./seed/seedData');
const { ensureReferenceData } = require('./services/referenceData.service');

async function bootstrap() {
  // Hard fail in production if unsafe configuration or missing secrets are detected
  env.validateProductionEnv(process.env);

  await connectDB();
  await ensureAllIndexes();
  await ensureReferenceData();

  if (!env.isProd && env.seedOnBoot) {
    await seedDatabase();
  }

  const server = http.createServer(app);
  const io = initSockets(server);
  app.set('io', io);

  startScheduler();

  server.listen(env.port, () => {
    console.log(`\n🚀 SchoolConnect India API running on http://localhost:${env.port} (${env.nodeEnv})`);
    console.log(`   Health    : http://localhost:${env.port}/health`);
    console.log(`   Sitemap   : http://localhost:${env.port}/sitemap.xml`);
    console.log(`   Razorpay  : ${env.isRazorpayLive ? 'LIVE' : 'DEV SANDBOX'}`);
    console.log(`   Resend    : ${env.isResendLive ? 'LIVE' : 'DEV OUTBOX'}`);
    console.log(`   Cloudinary: ${env.isCloudinaryLive ? 'LIVE' : 'LOCAL DEV STORAGE'}\n`);
  });

  const shutdown = async () => {
    console.log('\n[Server] Shutting down gracefully...');
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('[Server] Fatal startup error:', err.message || err);
  process.exit(1);
});
