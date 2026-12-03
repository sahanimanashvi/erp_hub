import type { Metadata } from "next";
import Script from "next/script";
import { Plus_Jakarta_Sans, Poppins } from "next/font/google";
import "./globals.css";
import { Chrome } from "@/components/layout/Chrome";
import { SiteAnalytics } from "@/components/SiteAnalytics";
import { RevealController } from "@/components/RevealController";
import { HoverMotion } from "@/components/HoverMotion";
import { WarmImages } from "@/components/WarmImages";
import { modules, social } from "@/lib/site";

// Plus Jakarta Sans is the 2026 redesign's single face — headings at 800 with
// tight tracking, body at 400. next/font self-hosts it at build time, so there
// is no CDN request at runtime and no flash of fallback text. Both variables
// point at it so existing --font-display consumers keep working.
const jakarta = Plus_Jakarta_Sans({
  // latin-ext carries ₹ (U+20B9); without it every price falls back to a
  // system font glyph. unicode-range means it only downloads where ₹ appears.
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-sans",
});

// Poppins is the "Skolar UI" homepage's face (2026-09 handoff). Exposed as a
// variable only; the homepage wrapper opts in with an arbitrary font-family
// class, so every other route keeps Plus Jakarta Sans.
const poppins = Poppins({
  // latin-ext carries ₹ (U+20B9); without it every price falls back to a
  // system font glyph. unicode-range means it only downloads where ₹ appears.
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-poppins",
});

const SITE_URL = "https://skolarbot.com";

// GA4's measurement id. Read at build time (NEXT_PUBLIC_*), never hardcoded,
// so a new property is an env change and a rebuild rather than a code edit.
const GA_ID = process.env.NEXT_PUBLIC_GA_ID;

export const metadata: Metadata = {
  // Absolute URLs for every og:/canonical value below — without this Next
  // emits them relative, which the crawlers that read them do not resolve.
  metadataBase: new URL(SITE_URL),
  title: {
    default: `Skolar Bot — AI-Powered School Management Software & ERP | ${modules.length}+ Modules`,
    template: "%s | Skolar Bot",
  },
  description:
    `Skolar Bot is an AI-powered school ERP and LMS for Indian schools with ${modules.length}+ modules — admissions, fees, attendance, exams, timetable, transport, communication — plus an AI Tutor, Live Learning Workspace, Kids Learning and AI Lab. One login for principals, teachers, students and parents.`,
  keywords: [
    "School ERP", "school management software", "school management system India", "AI tutor for schools",
    "LMS for schools", "fee management software", "attendance management", "school app", "Skolar Bot",
  ],
  applicationName: "Skolar Bot",
  openGraph: {
    type: "website",
    url: SITE_URL,
    siteName: "Skolar Bot",
    locale: "en_IN",
    title: "Skolar Bot — AI-Powered School Management Software & ERP",
    description: "One AI platform that runs the school and gives every learner a companion.",
  },
  twitter: {
    card: "summary_large_image",
    title: "Skolar Bot — AI-Powered School ERP, AI Tutor & Live Learning Workspace",
    description: "One AI platform that runs the school and gives every learner a companion.",
  },
  robots: { index: true, follow: true },
  // Google Search Console: paste the token from "HTML tag" verification into
  // NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION and rebuild. Empty = tag not emitted.
  verification: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION
    ? { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION }
    : undefined,
};

// Site-wide structured data: who we are (Organization) and the site itself
// (WebSite), with stable ids the per-page blocks point back at. The product
// (SoftwareApplication /#software) lives on the homepage; each feature page
// declares its own, as part of it — one triple everywhere told Google nothing
// about any page.
const JSON_LD = [
  {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": `${SITE_URL}/#organization`,
    name: "Skolar Bot",
    legalName: "Xenocipher Private Limited",
    url: SITE_URL,
    logo: `${SITE_URL}/skolarbot-lockup.png`,
    email: "skolar@xenocipher.com",
    telephone: "+91 76785 92540",
    contactPoint: [{ "@type": "ContactPoint", telephone: "+91 76785 92540", email: "skolar@xenocipher.com", contactType: "sales", areaServed: "IN", availableLanguage: ["en", "hi"] }],
    // The official profiles. `sameAs` is how a search engine confirms that this
    // Instagram, Facebook and LinkedIn page are the same organisation as
    // skolarbot.com, rather than three unrelated accounts using the name.
    // Read from the same list the footer renders, so they cannot disagree.
    sameAs: social.map((s) => s.href),
  },
  {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": `${SITE_URL}/#website`,
    name: "Skolar Bot",
    url: SITE_URL,
    publisher: { "@id": `${SITE_URL}/#organization` },
  },
];

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: browser extensions (dark mode, translators) add
    // attributes to <html> before React loads. It covers this tag only.
    <html lang="en" className={`${jakarta.variable} ${poppins.variable}`} suppressHydrationWarning>
      <body className="font-sans">
        {/* Google Tag Manager — container GTM-54WN37KF.
            Inside <body>, not a direct child of <html> and not in a manual
            <head>. A manual <head> is a second one (the App Router builds its
            own): the script was emitted twice and hydration threw. A bare child
            of <html> is invalid too — React 19 reports "<html> cannot contain a
            nested <script>" as three dev-overlay errors on every page.
            beforeInteractive still has Next inject it early in the real head,
            which is what GTM's instructions ask for. */}
        <Script id="gtm-base" strategy="beforeInteractive">
          {`(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
})(window,document,'script','dataLayer','GTM-54WN37KF');`}
        </Script>
        {/* Google Tag Manager (noscript) — the half that works without
            JavaScript, and it has to be the first thing in <body>. */}
        <noscript>
          <iframe
            src="https://www.googletagmanager.com/ns.html?id=GTM-54WN37KF"
            height="0"
            width="0"
            style={{ display: "none", visibility: "hidden" }}
          />
        </noscript>
        {/* Google Analytics 4 — gtag.js, property from NEXT_PUBLIC_GA_ID.
            Loaded once, here, and only when the id is set. The container above
            carries the OLDER property (G-N3GCW4EJHK) as a tag of its own, so
            the two never report the same property twice.

            send_page_view is off on purpose: the App Router navigates without
            reloading, so gtag's automatic page_view would count the landing
            page and nothing after it. [SiteAnalytics] sends every page_view,
            including the first. */}
        {GA_ID ? (
          <>
            <Script
              id="ga4-src"
              strategy="afterInteractive"
              src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`}
            />
            <Script id="ga4-config" strategy="afterInteractive">
              {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
window.gtag = window.gtag || gtag;
gtag('js', new Date());
gtag('config', '${GA_ID}', { send_page_view: false });`}
            </Script>
          </>
        ) : null}
        {/* Meta Pixel — 2257740831733952.
            Same placement and reasoning as GTM above: inside <body> with
            beforeInteractive, so Next puts it early in its own <head> rather
            than us building a second one. afterInteractive would work too, and
            would cost the first PageView on a visitor who leaves quickly. */}
        <Script id="meta-pixel" strategy="beforeInteractive">
          {`!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window, document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '2257740831733952');
fbq('track', 'PageView');`}
        </Script>
        {/* The no-JavaScript half. Deliberately NOT lazy: it is a 1×1 beacon,
            not a picture, and a beacon that loads when it scrolls into view
            never loads at all. */}
        <noscript>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            height="1"
            width="1"
            style={{ display: "none" }}
            src="https://www.facebook.com/tr?id=2257740831733952&ev=PageView&noscript=1"
            alt=""
          />
        </noscript>
        {/* Chrome decides which nav/footer this route gets — the redesign
            routes bring their own. */}
        <script
          type="application/ld+json"
          // JSON.stringify output contains no "<", so nothing here can close the tag.
          dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }}
        />
        <SiteAnalytics />
        <RevealController />
        <HoverMotion />
        <WarmImages />
        <Chrome>{children}</Chrome>
      </body>
    </html>
  );
}
