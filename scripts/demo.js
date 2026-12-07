// Classification: CONFIDENTIAL
// Runs the app on the local sample (data/fixture/catalogue.json) with demo logins.
// Works the same on Windows, Mac and Linux:  npm run demo
import { start } from '../server/index.js';

const port = Number(process.env.PORT || 3000);
await start({ dataSource: 'fixture', port });
console.log(`
Open http://localhost:${port} in your browser.
Demo logins (password: demo-password)
  admin@example.com     all brands, Admin page
  buyer.a@example.com   MISSGUIDED, KIZN, AiiRZ
  buyer.b@example.com   SUMWON, KSTM, 11SKNDS
Press Ctrl+C to stop.`);
