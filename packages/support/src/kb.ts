/**
 * Help centre (knowledge base). The articles below are the shipped texts; staff can change any title, summary or
 * body in the Admin CMS (keys kb.<slug>.title / .summary / .body, paragraphs split by a blank line). Shown only as
 * React text, so nothing in them can run; links are never made from article text.
 */
import { contentOverride, fillText } from '@helogen/ui';
export type KbLocale = 'en' | 'bn';
export type KbCategory = 'start' | 'money' | 'verify' | 'security' | 'social' | 'partners';
export interface KbArticle {
  slug: string;
  category: KbCategory;
  title: Record<KbLocale, string>;
  summary: Record<KbLocale, string>;
  body: Record<KbLocale, readonly string[]>;
  /** Where in the site the article is about (a page of ours, never an outside link). */
  related?: string;
}

export const KB_CATEGORIES: readonly KbCategory[] = ['start', 'money', 'verify', 'security', 'social', 'partners'];

export const KB: readonly KbArticle[] = [
  {
    slug: 'open-an-account', category: 'start', related: '/accounts/new',
    title: { en: 'Open a trading account', bn: 'ট্রেডিং অ্যাকাউন্ট খুলুন' },
    summary: { en: 'Real or demo, which type to choose, and how to change leverage.', bn: 'রিয়েল না ডেমো, কোন ধরন বেছে নেবেন, আর লিভারেজ কীভাবে বদলাবেন।' },
    body: {
      en: [
        'Go to Accounts and choose "Open account". Pick Demo to practise with test money, or Real to trade with your own money.',
        'Standard accounts suit most people. Pro accounts have lower spreads and a commission per trade.',
        'You can change leverage and the account name later from the account page. Your trading password is shown once; keep it safe.',
      ],
      bn: [
        'Accounts পেজে গিয়ে "Open account" চাপুন। টেস্ট টাকা দিয়ে অনুশীলন করতে Demo, নিজের টাকা দিয়ে ট্রেড করতে Real বেছে নিন।',
        'বেশিরভাগ মানুষের জন্য Standard অ্যাকাউন্ট ভালো। Pro অ্যাকাউন্টে স্প্রেড কম, তবে প্রতি ট্রেডে কমিশন আছে।',
        'লিভারেজ আর অ্যাকাউন্টের নাম পরে অ্যাকাউন্ট পেজ থেকে বদলাতে পারবেন। ট্রেডিং পাসওয়ার্ড একবারই দেখানো হয়; নিরাপদে রাখুন।',
      ],
    },
  },
  {
    slug: 'deposit-money', category: 'money', related: '/deposit',
    title: { en: 'Add money (deposit)', bn: 'টাকা জমা দিন (ডিপোজিট)' },
    summary: { en: 'Choose a method, pay on the provider page, and see the money in your wallet.', bn: 'একটি পদ্ধতি বেছে নিন, প্রোভাইডারের পেজে পেমেন্ট করুন, তারপর টাকা ওয়ালেটে দেখুন।' },
    body: {
      en: [
        'Go to Deposit, choose a method and an amount, then pay on the payment provider’s page.',
        'The money arrives only after the provider confirms the payment. Most methods take a few minutes.',
        'Deposits open after our team approves your NID (see Verify your identity).',
      ],
      bn: [
        'Deposit পেজে গিয়ে পদ্ধতি আর পরিমাণ বেছে নিন, তারপর পেমেন্ট প্রোভাইডারের পেজে টাকা দিন।',
        'প্রোভাইডার পেমেন্ট নিশ্চিত করলে তবেই টাকা আসে। বেশিরভাগ পদ্ধতিতে কয়েক মিনিট লাগে।',
        'আমাদের টিম আপনার NID অনুমোদন করলে ডিপোজিট চালু হয় (পরিচয় যাচাই দেখুন)।',
      ],
    },
  },
  {
    slug: 'withdraw-money', category: 'money', related: '/withdraw',
    title: { en: 'Take money out (withdrawal)', bn: 'টাকা তুলুন (উইথড্র)' },
    summary: { en: 'Why money goes back to the way you paid, and how long it takes.', bn: 'কেন টাকা যে পথে এসেছে সেই পথেই ফেরে, আর কত সময় লাগে।' },
    body: {
      en: [
        'Money goes back only to a card, bank account or wallet you have deposited from. This stops anyone who takes over your account from sending money elsewhere.',
        'Large withdrawals are checked by our team before they are paid.',
        'After you change your password or 2-step settings, withdrawals pause for 24 hours.',
      ],
      bn: [
        'টাকা শুধু সেই কার্ড, ব্যাংক অ্যাকাউন্ট বা ওয়ালেটে ফেরে যেখান থেকে আপনি জমা দিয়েছেন। এতে কেউ আপনার অ্যাকাউন্ট দখল করলেও অন্য জায়গায় টাকা পাঠাতে পারে না।',
        'বড় উইথড্র আমাদের টিম যাচাই করার পর পাঠানো হয়।',
        'পাসওয়ার্ড বা টু-স্টেপ সেটিং বদলানোর পর ২৪ ঘণ্টা উইথড্র বন্ধ থাকে।',
      ],
    },
  },
  {
    slug: 'verify-identity', category: 'verify', related: '/verification',
    title: { en: 'Verify your identity', bn: 'পরিচয় যাচাই করুন' },
    summary: { en: 'The four steps, your NID, and why deposits and trading wait for it.', bn: 'চারটি ধাপ, আপনার NID, আর কেন ডিপোজিট ও ট্রেডিং এর জন্য অপেক্ষা করে।' },
    body: {
      en: [
        'Verification has four steps: email, phone (a 6-digit SMS code), profile and your National ID card (NID).',
        'Write your name in the profile exactly as it is on your NID. Upload clear photos of the front and back.',
        'Our team checks every NID by hand, usually within a few hours. You can open accounts now; deposits and trading start after approval.',
      ],
      bn: [
        'ভেরিফিকেশনে চারটি ধাপ: ইমেইল, ফোন (৬ অঙ্কের SMS কোড), প্রোফাইল আর আপনার জাতীয় পরিচয়পত্র (NID)।',
        'প্রোফাইলে নাম ঠিক NID-তে যেভাবে লেখা সেভাবে লিখুন। NID-এর সামনে ও পেছনের পরিষ্কার ছবি দিন।',
        'আমাদের টিম প্রতিটি NID নিজে দেখে, সাধারণত কয়েক ঘণ্টার মধ্যে। অ্যাকাউন্ট এখনই খুলতে পারবেন; অনুমোদনের পর ডিপোজিট ও ট্রেডিং শুরু হয়।',
      ],
    },
  },
  {
    slug: 'support-pin', category: 'security', related: '/security',
    title: { en: 'Your support PIN', bn: 'আপনার সাপোর্ট পিন' },
    summary: { en: 'How we check it is really you when you call us.', bn: 'ফোন করলে আমরা কীভাবে নিশ্চিত হই যে আপনিই কথা বলছেন।' },
    body: {
      en: [
        'Set a 6-digit support PIN on the Security page. When you call us, our team asks for it to confirm it is you.',
        'Our staff never see your PIN; they can only check whether the number you say is right. After 3 wrong tries it locks for 1 hour.',
        'We will never ask for your password, 2-step code or full card number. Anyone who does is not from {site}.',
      ],
      bn: [
        'Security পেজে ৬ অঙ্কের একটি সাপোর্ট পিন সেট করুন। ফোন করলে আমাদের টিম আপনার পরিচয় নিশ্চিত করতে এটি জিজ্ঞেস করবে।',
        'আমাদের কর্মীরা আপনার পিন দেখতে পান না; আপনি যে নম্বর বলেন সেটা ঠিক কিনা শুধু যাচাই করতে পারেন। ৩ বার ভুল হলে ১ ঘণ্টা বন্ধ থাকে।',
        'আমরা কখনো পাসওয়ার্ড, টু-স্টেপ কোড বা পুরো কার্ড নম্বর চাই না। কেউ চাইলে সে {site} থেকে নয়।',
      ],
    },
  },
  {
    slug: 'protect-your-account', category: 'security', related: '/security',
    title: { en: 'Keep your account safe', bn: 'অ্যাকাউন্ট নিরাপদ রাখুন' },
    summary: { en: '2-step sign-in, passkeys and the anti-phishing code.', bn: 'টু-স্টেপ সাইন-ইন, পাসকি আর অ্যান্টি-ফিশিং কোড।' },
    body: {
      en: [
        'Turn on 2-step sign-in with an authenticator app, or add a passkey (fingerprint or face).',
        'Set an anti-phishing code: every real email from us shows it, so a fake email is easy to spot.',
        'Check "Signed-in devices" on the Security page and sign out any device you do not know.',
      ],
      bn: [
        'অথেন্টিকেটর অ্যাপ দিয়ে টু-স্টেপ সাইন-ইন চালু করুন, অথবা একটি পাসকি (আঙুলের ছাপ বা মুখ) যোগ করুন।',
        'একটি অ্যান্টি-ফিশিং কোড সেট করুন: আমাদের প্রতিটি আসল ইমেইলে এটি থাকে, তাই নকল ইমেইল সহজে চেনা যায়।',
        'Security পেজে "Signed-in devices" দেখুন এবং অচেনা কোনো ডিভাইস থাকলে সাইন আউট করুন।',
      ],
    },
  },
  {
    slug: 'copy-trading', category: 'social', related: '/social',
    title: { en: 'How copy trading works', bn: 'কপি ট্রেডিং কীভাবে কাজ করে' },
    summary: { en: 'Copy size, the performance fee and your stop level.', bn: 'কপির আকার, পারফরম্যান্স ফি আর আপনার স্টপ লেভেল।' },
    body: {
      en: [
        'When you copy a strategy, each closed trade is copied in proportion to the money you put in compared with the strategy’s account.',
        'The provider earns a fee only on new profit above your highest value, once a week and when you stop.',
        'Set a stop level: if your copy falls to it, copying stops and the rest goes back to your wallet.',
      ],
      bn: [
        'কোনো স্ট্র্যাটেজি কপি করলে প্রতিটি বন্ধ ট্রেড আপনার দেওয়া টাকা আর স্ট্র্যাটেজির অ্যাকাউন্টের অনুপাতে কপি হয়।',
        'প্রোভাইডার শুধু আপনার সর্বোচ্চ মানের উপরের নতুন লাভের উপর ফি পান — সপ্তাহে একবার আর কপি বন্ধ করলে।',
        'একটি স্টপ লেভেল দিন: কপির মান সেখানে নামলে কপি বন্ধ হয় এবং বাকি টাকা ওয়ালেটে ফেরে।',
      ],
    },
  },
  {
    slug: 'invite-friends', category: 'partners', related: '/referral',
    title: { en: 'Invite friends and earn', bn: 'বন্ধুদের আমন্ত্রণ করে আয় করুন' },
    summary: { en: 'When the reward is paid, and why it waits 30 days.', bn: 'পুরস্কার কখন দেওয়া হয়, আর কেন ৩০ দিন অপেক্ষা করে।' },
    body: {
      en: [
        'Share your invite link. When a friend signs up with it, completes verification and deposits at least 100 USD, you earn 20 USD.',
        'The reward is held for 30 days, then paid into your wallet. This protects against fake sign-ups and payment reversals.',
        'Inviting yourself (a second account, the same device or the same card) is not allowed; such rewards are not paid.',
      ],
      bn: [
        'আপনার আমন্ত্রণ লিংক শেয়ার করুন। কোনো বন্ধু সেটি দিয়ে সাইন আপ করে, ভেরিফিকেশন শেষ করে এবং কমপক্ষে ১০০ USD জমা দিলে আপনি ২০ USD পাবেন।',
        'পুরস্কার ৩০ দিন আটকে রাখা হয়, তারপর আপনার ওয়ালেটে আসে। এতে ভুয়া সাইন-আপ আর পেমেন্ট ফেরত নেওয়া থেকে সুরক্ষা হয়।',
        'নিজেকে আমন্ত্রণ করা (দ্বিতীয় অ্যাকাউন্ট, একই ডিভাইস বা একই কার্ড) অনুমোদিত নয়; এমন পুরস্কার দেওয়া হয় না।',
      ],
    },
  },
  {
    slug: 'become-a-partner', category: 'partners', related: '/referral',
    title: { en: 'Become a partner', bn: 'পার্টনার হোন' },
    summary: { en: 'Earn commission on every lot your clients trade.', bn: 'আপনার ক্লায়েন্টদের প্রতিটি লট ট্রেডে কমিশন পান।' },
    body: {
      en: [
        'Partners bring clients and earn a commission for every lot those clients trade on real accounts.',
        'Apply from the Invite page. Our team reviews every application and sets your rate.',
        'The partner area shows your clients without their names or contact details, and your commission. Commission is held for 30 days, then paid into your wallet.',
      ],
      bn: [
        'পার্টনাররা ক্লায়েন্ট আনেন এবং সেই ক্লায়েন্টরা রিয়েল অ্যাকাউন্টে যত লট ট্রেড করেন তার প্রতিটিতে কমিশন পান।',
        'Invite পেজ থেকে আবেদন করুন। আমাদের টিম প্রতিটি আবেদন দেখে আপনার রেট ঠিক করে।',
        'পার্টনার এরিয়ায় আপনার ক্লায়েন্টদের নাম বা যোগাযোগের তথ্য ছাড়া দেখানো হয়, সাথে আপনার কমিশন। কমিশন ৩০ দিন আটকে থাকে, তারপর ওয়ালেটে আসে।',
      ],
    },
  },
];

/** Articles matching every word of the query (title, summary and text), best title matches first. */
/** Editable fields of every article, as content keys (for the Admin CMS). */
export function kbDefaults(locale: KbLocale): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of KB) {
    out[`kb.${a.slug}.title`] = a.title[locale];
    out[`kb.${a.slug}.summary`] = a.summary[locale];
    out[`kb.${a.slug}.body`] = a.body[locale].join('\n\n');
  }
  return out;
}

/** The articles as customers see them now: Admin CMS changes applied, brand names filled in. */
export function liveKb(): KbArticle[] {
  const pick = (a: KbArticle, field: 'title' | 'summary', l: KbLocale) => fillText(l, contentOverride(l, `kb.${a.slug}.${field}`) ?? a[field][l]);
  const body = (a: KbArticle, l: KbLocale) => {
    const o = contentOverride(l, `kb.${a.slug}.body`);
    return (o ? o.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean) : [...a.body[l]]).map((x) => fillText(l, x));
  };
  return KB.map((a) => ({
    ...a,
    title: { en: pick(a, 'title', 'en'), bn: pick(a, 'title', 'bn') },
    summary: { en: pick(a, 'summary', 'en'), bn: pick(a, 'summary', 'bn') },
    body: { en: body(a, 'en'), bn: body(a, 'bn') },
  }));
}

export function searchKb(query: unknown, locale: KbLocale): KbArticle[] {
  const words = typeof query === 'string' ? query.normalize('NFC').toLowerCase().split(/\s+/).filter((w) => w.length >= 2).slice(0, 8) : [];
  const live = liveKb();
  if (!words.length) return live;
  const scored = live.map((a) => {
    const title = a.title[locale].toLowerCase() + ' ' + a.title.en.toLowerCase();
    const all = `${title} ${a.summary[locale]} ${a.body[locale].join(' ')} ${a.summary.en} ${a.body.en.join(' ')}`.toLowerCase();
    if (!words.every((w) => all.includes(w))) return null;
    return { a, score: words.filter((w) => title.includes(w)).length };
  }).filter((x): x is { a: KbArticle; score: number } => x !== null);
  return scored.sort((x, y) => y.score - x.score).map((x) => x.a);
}

export function kbArticle(slug: unknown): KbArticle | null {
  return typeof slug === 'string' ? liveKb().find((a) => a.slug === slug) ?? null : null;
}
