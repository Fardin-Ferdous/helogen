// Fonts for the violet Helogen Trader look. next/font downloads them at build time and serves them from our own
// domain, so the CSP (font-src 'self') stays as it is and no visitor data goes to Google.
import { Geist, Geist_Mono, Instrument_Serif } from 'next/font/google';

export const body = Geist({ subsets: ['latin'], variable: '--font-body', display: 'swap' });
export const code = Geist_Mono({ subsets: ['latin'], variable: '--font-code', display: 'swap' });
// Display serif: only for large headings (hero, page titles). Body text never uses it.
export const display = Instrument_Serif({ subsets: ['latin'], weight: '400', style: ['normal', 'italic'], variable: '--font-serif-face', display: 'swap' });

export const fontClasses = `${body.variable} ${code.variable} ${display.variable}`;
