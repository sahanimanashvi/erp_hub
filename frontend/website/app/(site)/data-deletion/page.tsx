import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, type LegalSection } from "@/components/legal/LegalPage";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  title: "Data Deletion Instructions — Skolar Bot",
  description:
    "How to ask Xenocipher Private Limited to delete personal data held by Skolar Bot, including data received through Facebook, Instagram and WhatsApp.",
};

const mail = <a className="text-brand-600 hover:underline" href={`mailto:${site.email}?subject=Data%20deletion%20request`}>{site.email}</a>;

const sections: LegalSection[] = [
  {
    id: "request",
    title: "How to request deletion",
    body: (
      <>
        <p>Send an email to {mail} with the subject <strong>&ldquo;Data deletion request&rdquo;</strong> and include:</p>
        <ul className="mt-3 list-disc space-y-2 pl-5">
          <li>your name;</li>
          <li>
            how you contacted us — your <strong>WhatsApp number</strong>, your <strong>Facebook</strong>{" "}
            name or <strong>Instagram</strong> username, or the email you used on our website;
          </li>
          <li>anything else that helps us find your data (for example the date you messaged us).</li>
        </ul>
        <p className="mt-3">
          You can also send the same request as a WhatsApp message to <strong>{site.phone}</strong>.
        </p>
      </>
    ),
  },
  {
    id: "what-happens",
    title: "What happens next",
    body: (
      <ol className="list-decimal space-y-2 pl-5">
        <li>We may ask you to confirm the request from the same number, account or email, so nobody can delete someone else&rsquo;s data.</li>
        <li>
          We delete your messages, comments and contact details received through Facebook, Instagram
          and WhatsApp, and your website enquiries, from our systems.
        </li>
        <li>We add your number or account to a do-not-contact list, so we never message you again.</li>
        <li>We confirm by email or WhatsApp once it is done — within 30 days of your request.</li>
      </ol>
    ),
  },
  {
    id: "what-we-keep",
    title: "What we may keep",
    body: (
      <ul className="list-disc space-y-2 pl-5">
        <li>The minimum record needed to honour your do-not-contact request.</li>
        <li>Information the law requires us to keep (for example invoices), for as long as it requires.</li>
        <li>
          Data a school has entered into the {site.name} platform about its own students or staff: we
          delete it on the school&rsquo;s instruction, so please contact your school — we will help them.
        </li>
      </ul>
    ),
  },
  {
    id: "meta-copies",
    title: "Copies held by Meta",
    body: (
      <p>
        Deleting data from our systems does not delete it from Facebook, Instagram or WhatsApp. You can
        delete your own comments and messages in those apps, and manage what Meta keeps in your{" "}
        <a className="text-brand-600 hover:underline" href="https://accountscenter.facebook.com/" rel="noreferrer">Meta Accounts Center</a>.
        See also our <Link className="text-brand-600 hover:underline" href="/privacy">Privacy Policy</Link>.
      </p>
    ),
  },
];

export default function DataDeletionPage() {
  return (
    <LegalPage
      title="Data Deletion Instructions"
      intro={
        <p>
          You can ask {site.company} to delete the personal data {site.name} holds about you, including
          data we received when you messaged or commented on our Facebook Page, Instagram account
          (@skolarbot_official) or WhatsApp Business number.
        </p>
      }
      sections={sections}
    />
  );
}
