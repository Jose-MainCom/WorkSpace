// `node --import ./src/load-env.js …`: load .env before the app's own modules read process.env.
import { loadEnv } from './env.js';

loadEnv();
