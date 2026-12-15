// Runs the web service with fake job data — no internet needed. `npm run demo`
import { installMockFetch } from './mock-fetch.js';
installMockFetch();
const { createServer } = await import('../src/server.js');
const port = Number(process.env.PORT || 3000);
createServer().listen(port, () => console.log(`DEMO (fake data) at http://localhost:${port}`));
