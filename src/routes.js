// Order matters: public.js ends with the /:location and /:location/:trade catch-alls, so it stays last.
import * as members from './pages/members.js';
import * as growth from './pages/growth.js';
import * as admin from './pages/admin.js';
import * as legal from './pages/legal.js';
import * as landing from './pages/landing.js';
import * as report from './report/routes.js';
import * as trades from './pages/trades.js';
import * as pub from './pages/public.js';
export const modules = [members, growth, admin, legal, landing, report, trades, pub];
