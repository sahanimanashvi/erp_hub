import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, type LegalSection } from "@/components/legal/LegalPage";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  title: "Terms of Service — Skolar Bot",
  description: "Terms for using the Skolar Bot website, apps and official messaging channels, operated by Xenocipher Private Limited.",
};

const sections: LegalSection[] = [
  {
    id: "agreement",
    title: "Agreement",
    body: (
      <p>
        These terms apply when you use skolarbot.com, the {site.name} apps, or message our official
        Facebook Page, Instagram account or WhatsApp Business number. They are offered by{" "}
        <strong>{site.company}</strong>. Schools that subscribe to the {site.name} platform also have a
        separate agreement with us, which takes priority over these terms for their use of the platform.
      </p>
    ),
  },
  {
    id: "use",
    title: "Using our website and channels",
    body: (
      <ul className="list-disc space-y-2 pl-5">
        <li>Give accurate information in forms and messages.</li>
        <li>Do not misuse our services: no spam, harmful content, attempts to break security, or automated scraping.</li>
        <li>Do not share someone else&rsquo;s personal data with us without their permission.</li>
      </ul>
    ),
  },
  {
    id: "messaging",
    title: "Messages and AI-assisted replies",
    body: (
      <>
        <p>
          When you contact us on WhatsApp, Facebook or Instagram, we may send replies, booking
          confirmations and reminders about the request you made. Reply <strong>STOP</strong> at any
          time to stop WhatsApp messages. Standard messaging charges from your mobile operator may apply.
        </p>
        <p className="mt-3">
          Some replies are drafted with AI and reviewed by our team. They are for general information;
          fees, admissions and contract terms are confirmed only in writing by our team.
        </p>
      </>
    ),
  },
  {
    id: "content",
    title: "Our content",
    body: (
      <p>
        The website, apps, logos and content belong to {site.company} or its licensors. You may view
        and share them for your own evaluation of {site.name}, but not copy, resell or modify them
        without our written permission.
      </p>
    ),
  },
  {
    id: "liability",
    title: "Availability and liability",
    body: (
      <p>
        We work to keep our services available and accurate, but the website and messaging channels
        are provided &ldquo;as is&rdquo;, without guarantees of uninterrupted availability. To the extent
        the law allows, {site.company} is not liable for indirect or consequential loss arising from use
        of the website or messaging channels.
      </p>
    ),
  },
  {
    id: "privacy",
    title: "Privacy",
    body: (
      <p>
        How we handle personal data is explained in our{" "}
        <Link className="text-brand-600 hover:underline" href="/privacy">Privacy Policy</Link>, and you can
        ask for deletion on the <Link className="text-brand-600 hover:underline" href="/data-deletion">Data Deletion</Link> page.
      </p>
    ),
  },
  {
    id: "law-changes",
    title: "Law, changes and contact",
    body: (
      <p>
        These terms are governed by the laws of India. We may update them; the date at the top shows
        the latest version. Questions:{" "}
        <a className="text-brand-600 hover:underline" href={`mailto:${site.email}`}>{site.email}</a>.
      </p>
    ),
  },
];

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      intro={<p>Please read these terms before using the {site.name} website, apps or messaging channels.</p>}
      sections={sections}
    />
  );
}
