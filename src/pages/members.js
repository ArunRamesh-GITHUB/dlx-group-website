// Paid journey and member area. The handlers live in src/members/.
import * as checkout from '../members/checkout.js';
import * as auth from '../members/auth.js';
import * as dashboard from '../members/dashboard.js';
import * as account from '../members/account.js';

export const routes = [checkout, auth, dashboard, account].flatMap(m => m.routes);
