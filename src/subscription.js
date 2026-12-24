// The subscription contract in one place: shown at checkout and on /terms, and emailed to each subscriber.
// DRAFT for professional review. Change TERMS_VERSION whenever the wording changes.
// Every statement here must match what the code does; see memo/web/COMPLIANCE_REVIEW.md in the private repo.
import { BRAND, price } from './config.js';

export const TERMS_VERSION = '2026-12-23';
export const CONSENT = 'I agree to the terms of service and subscription terms. I ask for my access to start now, before the 14-day cancellation period ends.';
export const businessAddress = (env, cfg) => env.BUSINESS_ADDRESS || cfg.businessAddress || '';

// The "key" information the law wants together, on its own, just before payment (DMCC Act 2024, Sch 23 Part 1).
export const keyInfo = cfg => [
  `${price(cfg)} today, then ${price(cfg)} every ${cfg.plan.interval} until you cancel. No VAT is added. There is no free trial.`,
  `Minimum total you must pay: ${price(cfg)}. There is no minimum term.`,
  'This contract does not allow us to change how much or how often you pay.',
  `Cancel at any time, with no notice period: sign in, open Billing and press "Cancel subscription", or email ${BRAND.email}. You keep access to the end of the period you have paid for.`,
  'Reminder: every six months we email you within the 7 days before that payment is taken.',
  '14-day cancellation: cancel within 14 days after the day you join and we refund what you have paid in full.'
];

export const cancellationForm = [
  `To DLX Solutions Group Limited, trading as DLX Intelligence, ${BRAND.email}:`,
  'I hereby give notice that I cancel my contract for the supply of the following service: DLX Intelligence subscription.',
  'Ordered on:',
  'Name of consumer:',
  'Email address used to subscribe:',
  'Date:'
];

export function contract(env, cfg) {
  const address = businessAddress(env, cfg), name = cfg.plan.name;
  return [
    ['Who the contract is between', [
      `You (the subscriber) and DLX Solutions Group Limited, trading as DLX Intelligence, registered in England and Wales, company number 17033961.${address ? ` Address: ${address}.` : ''} Email: ${BRAND.email}. We are not VAT registered.`,
      'The contract starts when your payment is confirmed. It is in English. You must be 18 or over.'
    ]],
    ['The service', [
      `${name} is online access, for one person, to planning and development records for covered East Midlands areas, with our own classification, search, saved projects and notes, saved searches with an optional weekly email alert, printable area reports and CSV export of up to ${cfg.exportRowsPerMonth} rows a calendar month.`,
      'Access starts as soon as payment is confirmed. You need an internet connection, an up-to-date web browser and access to your email: you sign in with a link we email to you, not a password. There is no app to install.',
      'A record is not a confirmed contract, tender, buyer, start date or requirement for any goods or services. Coverage and how up to date it is vary by area; see the data sources page. We do not guarantee that you will win work.'
    ]],
    ['Price, payment and renewal', [
      `${price(cfg)} is charged when you join and then every ${cfg.plan.interval} on the same billing date (or the last day of a shorter month) until you cancel. Payment is taken by Stripe using the method you choose. We do not see your full card details.`,
      'This contract does not allow us to change the amount or frequency of your payments.',
      'Every six months we email you a reminder within the 7 days before that payment is taken.',
      'If a payment fails we email you. Your access may continue for up to 7 days after the paid period while payment is retried, and then stops until payment succeeds.'
    ]],
    ['Cancelling', [
      `You can cancel at any time with no notice period and no cancellation fee. Sign in, open Billing and press "Cancel subscription", or email ${BRAND.email} from your subscription email address. No phone call is needed.`,
      'You are not charged again, and you keep access to the end of the period you have paid for. We email you confirmation. If a payment is overdue when you cancel online, the subscription ends at once.'
    ]],
    ['14-day cancellation and refunds', [
      'You may cancel for any reason within 14 days after the day you join, and we will refund everything you have paid under this contract, even though you asked for access to start at once. We give this to every subscriber, whether or not the law requires it for you.',
      `Use the "Cancel now under the 14-day right" button on your Billing page, email ${BRAND.email}, or send us the cancellation form on the refunds page. Telling us before the 14 days end is enough. Access ends when you cancel.`,
      'We pay the refund without undue delay, and within 14 days after the day you cancel, to the payment method you used.',
      'After the 14 days, payments already made are not refunded for unused time, except where these terms or the law say otherwise.',
      ...(cfg.guaranteeEnabled ? ['Money-back guarantee: if the service is not useful to your business, tell us within 14 days of your first payment and we will refund it. Once per customer.'] : [])
    ]],
    ['Your legal rights if something is wrong', [
      'If you are a consumer, the Consumer Rights Act 2015 says digital content must be of satisfactory quality, fit for purpose and as described, and services must be provided with reasonable care and skill. If they are not, you may be entitled to repair or replacement, repeat performance, a price reduction or a refund. Nothing in these terms affects these or your other legal rights. Citizens Advice can tell you more.'
    ]],
    ['Acceptable use', [
      'One person per account. Keep your sign-in links private and do not share your access.',
      'Do not scrape or bulk copy the service, get round its limits, interfere with its security, or resell or republish the service or its exports.',
      'You are responsible for how you contact anyone. Follow data protection and marketing law. Do not send marketing email or texts to private individuals without their consent, and screen calls against the Telephone Preference Service. Do not use records to harass, discriminate or cause distress.',
      'If you seriously or repeatedly break these rules we may suspend or end your subscription. We will tell you why, and refund payment for any unused time less any loss the breach has caused us.'
    ]],
    ['Data licence', [
      'Source records are public planning information published under the licences shown with each record, and stay subject to those licences, including any attribution they require. Nothing here limits your rights under them.',
      'Our classification, selection, presentation and software belong to us or our licensors. While you subscribe you may use the service and your exports for your own business or personal research. You may keep files you have already exported for that use after you leave. You may not pass them on as a list or data product.',
      'Exports may contain information about identifiable people. You are responsible for handling it lawfully.'
    ]],
    ['Our responsibility to you', [
      'Sources can be wrong, incomplete or out of date, and the service may sometimes be unavailable. Check the council record before acting.',
      'We do not exclude or limit liability for death or personal injury caused by negligence, for fraud or fraudulent misrepresentation, for your statutory rights as a consumer, or for anything else the law does not allow us to limit.',
      'Consumers: we are responsible for loss or damage that is a foreseeable result of our breaking this contract or failing to use reasonable care. We are not responsible for loss that was not foreseeable, or for business losses.',
      'Business customers: we are not liable for loss of profit, revenue, contracts, business or goodwill, or for indirect loss, and our total liability in any 12 months is limited to the greater of £100 and the fees you paid in those 12 months.'
    ]],
    ['Ending or changing the contract', [
      'If we stop providing the service we will give you at least 30 days’ notice by email where we can, stop taking payments and refund any time you have paid for and will not receive.',
      'The terms emailed to you when you join are the ones that apply to your subscription. A later version applies to you only if you agree to it, or where a change is required by law.'
    ]],
    ['Complaints and law', [
      `Email ${BRAND.email}. We aim to acknowledge within 5 working days and to answer within 14 days. We do not belong to an alternative dispute resolution scheme or a trade code of conduct. We take no deposits and offer no separate guarantee or after-sales service beyond what these terms describe.`,
      'The law of England and Wales applies and its courts can hear disputes. If you are a consumer living in Scotland or Northern Ireland you can also bring a claim in your local courts, and you keep the protection of the law where you live.'
    ]]
  ];
}

export const contractText = (env, cfg) => [`SUBSCRIPTION TERMS (version ${TERMS_VERSION}, draft awaiting legal review)`, 'KEY INFORMATION', ...keyInfo(cfg).map(x => '- ' + x),
  ...contract(env, cfg).flatMap(([title, ps]) => [title.toUpperCase(), ...ps]), 'CANCELLATION FORM (only if you wish to cancel)', cancellationForm.join('\n')].join('\n\n');
