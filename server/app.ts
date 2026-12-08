import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import dotenv from 'dotenv';
import apiRouter from './api.ts';
import { initializeDatabase, isNeonConnected, getDatabaseUrl } from './db.ts';

dotenv.config();

const app = express();

// Request body parsing with generous limits for camera uploads
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

// CORS & API headers middleware
app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

// Serverless-friendly lazy database initialization
let initDbPromise: Promise<any> | null = null;
let initDbInFlight = false;
export function ensureDbInitialized() {
  if (isNeonConnected()) {
    return Promise.resolve({ success: true });
  }
  if (!initDbInFlight && getDatabaseUrl()) {
    initDbPromise = null;
  }
  if (!initDbPromise) {
    initDbInFlight = true;
    initDbPromise = initializeDatabase().then((res) => {
      initDbInFlight = false;
      if (res.success) {
        console.log('Neon PostgreSQL ready:', res.message);
      } else {
        console.warn('Database notice:', res.message);
        if (getDatabaseUrl()) {
          initDbPromise = null;
        }
      }
      return res;
    }).catch((err) => {
      initDbInFlight = false;
      console.warn('Database initialization error:', err?.message || err);
      initDbPromise = null;
    });
  }
  return initDbPromise;
}

// Kick off initialization
ensureDbInitialized();

// Middleware: wait for DB init and disable CDN caching on all API requests
const API_PREFIXES = ['/api', '/auth', '/products', '/categories', '/orders', '/seller', '/admin', '/db', '/notifications', '/reports', '/payment-receipts', '/health'];
app.use(async (req: Request, res: Response, next: NextFunction) => {
  const isApiPath = API_PREFIXES.some((prefix) => req.path === prefix || req.path.startsWith(`${prefix}/`));
  if (isApiPath) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    try {
      await ensureDbInitialized();
    } catch {}
  }
  next();
});

// Health check endpoint
app.get('/health', (_req, res) => {
  res.json({
    status: 'healthy',
    databaseConfigured: Boolean(getDatabaseUrl()),
    databaseConnected: isNeonConnected(),
    timestamp: new Date().toISOString()
  });
});

// Mount API router on both '/api' and root to support Vercel rewrites seamlessly
app.use('/api', apiRouter);
app.use(apiRouter);

export default app;
