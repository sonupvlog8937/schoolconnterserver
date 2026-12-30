const { Server } = require('socket.io');
const env = require('../config/env');
const { verifyAccessToken } = require('../utils/jwt');
const { User, Conversation, Message } = require('../models');
const { ACCOUNT_STATUS } = require('../constants/roles');
const { registerSocketEmitter } = require('../services/notification.service');

const onlineUsers = new Map(); // userId -> Set<socketId>

async function isParticipant(conversationId, userId) {
  if (!conversationId || !userId) return null;
  try {
    const convo = await Conversation.findById(conversationId).select('participants');
    if (!convo) return null;
    const ok = convo.participants.some((p) => String(p) === String(userId));
    return ok ? convo : null;
  } catch {
    return null;
  }
}

function initSockets(httpServer) {
  const allowedOrigins = env.isProd
    ? [
        env.clientUrl,
        'http://localhost:8081',
        'http://127.0.0.1:8081',
        'http://localhost:19006',
        'capacitor://localhost',
      ].filter(Boolean)
    : [
        env.clientUrl,
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'http://localhost:4173',
        'http://localhost:8081',
        'http://localhost:19006',
      ].filter(Boolean);

  const io = new Server(httpServer, {
    cors: {
      origin: (origin, cb) => {
        if (
          !origin ||
          allowedOrigins.includes(origin) ||
          origin.startsWith('exp://') ||
          !env.isProd
        ) {
          return cb(null, true);
        }
        return cb(new Error('Not allowed by CORS'));
      },
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  // Register notification emitter hook
  registerSocketEmitter((userId, event, payload) => {
    io.to(`user:${userId}`).emit(event, payload);
  });

  io.use(async (socket, next) => {
    try {
      const token =
        socket.handshake.auth?.token ||
        (socket.handshake.headers.authorization || '').replace(/^Bearer\s+/i, '');
      if (!token) return next(new Error('Authentication required'));
      const decoded = verifyAccessToken(token);
      const user = await User.findById(decoded.sub).select('role accountStatus isDeleted');
      if (
        !user ||
        user.isDeleted ||
        user.accountStatus === ACCOUNT_STATUS.SUSPENDED ||
        user.accountStatus === ACCOUNT_STATUS.DEACTIVATED
      ) {
        return next(new Error('Account unavailable'));
      }
      socket.userId = String(user._id);
      socket.userRole = user.role;
      return next();
    } catch {
      return next(new Error('Invalid token'));
    }
  });

  io.on('connection', async (socket) => {
    const uid = socket.userId;
    socket.join(`user:${uid}`);

    if (!onlineUsers.has(uid)) onlineUsers.set(uid, new Set());
    onlineUsers.get(uid).add(socket.id);

    await User.findByIdAndUpdate(uid, { isOnline: true, lastSeenAt: new Date() }).catch(() => {});
    io.emit('presence:update', { userId: uid, isOnline: true });

    socket.on('conversation:join', async (conversationId) => {
      const convo = await isParticipant(conversationId, uid);
      if (convo) {
        socket.join(`conv:${conversationId}`);
      }
    });

    socket.on('conversation:leave', (conversationId) => {
      if (conversationId) socket.leave(`conv:${conversationId}`);
    });

    socket.on('typing:start', async (payload = {}) => {
      const { conversationId } = payload || {};
      const convo = await isParticipant(conversationId, uid);
      if (!convo) return;
      socket.to(`conv:${conversationId}`).emit('typing:update', {
        conversationId,
        userId: uid,
        isTyping: true,
      });
    });

    socket.on('typing:stop', async (payload = {}) => {
      const { conversationId } = payload || {};
      const convo = await isParticipant(conversationId, uid);
      if (!convo) return;
      socket.to(`conv:${conversationId}`).emit('typing:update', {
        conversationId,
        userId: uid,
        isTyping: false,
      });
    });

    socket.on('message:read', async (payload = {}) => {
      const { conversationId } = payload || {};
      const convo = await isParticipant(conversationId, uid);
      if (!convo) return;
      try {
        await Message.updateMany(
          { conversationId, senderId: { $ne: uid }, readBy: { $ne: uid } },
          { $addToSet: { readBy: uid } }
        );
        await Conversation.updateOne(
          { _id: conversationId },
          { $set: { [`unreadCounts.${uid}`]: 0 } }
        );
        socket.to(`conv:${conversationId}`).emit('message:read:ack', {
          conversationId,
          readerId: uid,
          readAt: new Date().toISOString(),
        });
      } catch {
        // ignore transient read ack errors
      }
    });

    socket.on('disconnect', async () => {
      const set = onlineUsers.get(uid);
      if (set) {
        set.delete(socket.id);
        if (set.size === 0) {
          onlineUsers.delete(uid);
          await User.findByIdAndUpdate(uid, { isOnline: false, lastSeenAt: new Date() }).catch(() => {});
          io.emit('presence:update', { userId: uid, isOnline: false, lastSeenAt: new Date().toISOString() });
        }
      }
    });
  });

  return io;
}

module.exports = { initSockets };
