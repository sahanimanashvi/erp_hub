import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, type LegalSection } from "@/components/legal/LegalPage";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  title: "Privacy Policy — Skolar Bot",
  description:
    "How Xenocipher Private Limited collects, uses, shares and deletes personal data for Skolar Bot, including data received through Facebook, Instagram and WhatsApp.",
};

const mail = <a className="text-brand-600 hover:underline" href={`mailto:${site.email}`}>{site.email}</a>;

const sections: LegalSection[] = [
  {
    id: "who-we-are",
    title: "Who we are",
    body: (
      <>
        <p>
          {site.name} is a school platform (ERP, LMS, AI tutor and related apps) and the Skolar Bot
          assistant, operated by <strong>{site.company}</strong> (&ldquo;Xenocipher&rdquo;, &ldquo;we&rdquo;,
          &ldquo;us&rdquo;). This policy covers the website skolarbot.com and its sub-domains, our enquiry
          and demo forms, and our official accounts on Facebook, Instagram and WhatsApp.
        </p>
        <p className="mt-3">
          When a school uses the {site.name} platform for its own students, parents and staff, the
          school decides how that data is used and we process it on the school&rsquo;s behalf. The
          school&rsquo;s own privacy notice applies to that data; this policy explains our part.
        </p>
      </>
    ),
  },
  {
    id: "data-we-collect",
    title: "What data we collect",
    body: (
      <ul className="list-disc space-y-2 pl-5">
        <li>
          <strong>Demo and contact requests:</strong> your name, work email, school name, phone number
          (optional) and your message, and — only if you tick the optional box — your consent to receive
          SkolarBot updates on WhatsApp, recorded with the wording you agreed to and the time.
        </li>
        <li>
          <strong>Admission enquiries on a school&rsquo;s page:</strong> the child&rsquo;s name, the
          parent&rsquo;s name, phone number and email, which we pass to that school.
        </li>
        <li>
          <strong>Messages on Facebook, Instagram and WhatsApp:</strong> see section 3.
        </li>
        <li>
          <strong>School platform accounts:</strong> the account and school records a school adds to
          the platform (for example names, class details, attendance and fee records).
        </li>
        <li>
          <strong>Automatically:</strong> pages visited, device and browser type, approximate location
          derived from your IP address, and cookies used by Google Tag Manager and Google Analytics;
          our servers also keep standard technical logs (IP address, time, requested page) for
          security.
        </li>
      </ul>
    ),
  },
  {
    id: "meta-platforms",
    title: "Data from Facebook, Instagram and WhatsApp",
    body: (
      <>
        <p>
          We run the official <strong>Skolar Bot Facebook Page</strong>, the Instagram account{" "}
          <strong>@skolarbot_official</strong> and the <strong>WhatsApp Business</strong> number{" "}
          <strong>{site.phone}</strong>. We connect to them through Meta&rsquo;s official APIs
          (the Facebook Graph API, the Instagram Graph API and the WhatsApp Business Platform).
          When you interact with these accounts we receive:
        </p>
        <ul className="mt-3 list-disc space-y-2 pl-5">
          <li>
            <strong>WhatsApp:</strong> your WhatsApp phone number, the profile name you set, the
            messages and media you send us, buttons you tap in our messages, and delivery and read
            status of the messages we send.
          </li>
          <li>
            <strong>Facebook:</strong> your public name and Facebook-assigned ID, and the comments and
            mentions you post on or about our Page.
          </li>
          <li>
            <strong>Instagram:</strong> your username and Instagram-assigned ID, comments and mentions
            on our posts, and direct messages you send to our account.
          </li>
        </ul>
        <p className="mt-3">
          We use this data only to reply to you, provide the information or service you asked for
          (for example confirming or rescheduling a demo), keep a record of the conversation, and
          handle requests to stop or delete. We do <strong>not</strong> sell it, we do not use it to
          build advertising profiles, and we do not send you WhatsApp marketing unless you have
          agreed to receive it — for example by ticking the WhatsApp updates box on our demo form, or
          saying yes when we ask in a chat. Replying <strong>STOP</strong> withdraws that consent. Messages you receive from us outside a conversation you started use
          templates approved by Meta.
        </p>
        <p className="mt-3">
          Some replies may be drafted with the help of AI (see section 4); a member of our team
          reviews them before they are sent. Meta also processes this data under its own policies:
          see the{" "}
          <a className="text-brand-600 hover:underline" href="https://www.facebook.com/privacy/policy/" target="_blank" rel="noreferrer">Meta Privacy Policy</a>{" "}
          and the{" "}
          <a className="text-brand-600 hover:underline" href="https://www.whatsapp.com/legal/privacy-policy" target="_blank" rel="noreferrer">WhatsApp Privacy Policy</a>.
        </p>
      </>
    ),
  },
  {
    id: "how-we-use",
    title: "How we use data",
    body: (
      <ul className="list-disc space-y-2 pl-5">
        <li>To reply to enquiries, arrange and remind you about demos, and provide support.</li>
        <li>To provide and maintain the {site.name} platform for schools that use it.</li>
        <li>
          To send product updates or offers, only where you have agreed; you can stop them at any time.
        </li>
        <li>
          To draft replies faster using AI services. AI output is reviewed by our team before it is
          sent, and we do not allow these providers to use your data to train their models where the
          service offers that choice.
        </li>
        <li>To understand how the website is used and improve it.</li>
        <li>To keep our services secure, prevent abuse, and meet legal obligations.</li>
      </ul>
    ),
  },
  {
    id: "sharing",
    title: "Who we share data with",
    body: (
      <>
        <p>We share personal data only with:</p>
        <ul className="mt-3 list-disc space-y-2 pl-5">
          <li><strong>Meta Platforms</strong> (Facebook, Instagram, WhatsApp) — to deliver and receive messages and comments.</li>
          <li><strong>OpenAI</strong> — AI services that help draft replies and power AI features.</li>
          <li><strong>Microsoft</strong> — email delivery.</li>
          <li><strong>Google</strong> — website analytics and tag management.</li>
          <li><strong>Hosting and infrastructure providers</strong> that run our servers.</li>
          <li><strong>Schools</strong> — the school you enquire with, or whose platform account you use.</li>
          <li><strong>Authorities</strong> — when the law requires it.</li>
        </ul>
        <p className="mt-3">
          These providers act on our instructions. Some of them process data outside India. We never
          sell personal data.
        </p>
      </>
    ),
  },
  {
    id: "security-retention",
    title: "Security and how long we keep data",
    body: (
      <>
        <p>
          Access to personal data is limited to staff who need it. Messages received from
          Facebook, Instagram and WhatsApp, and the credentials that connect our accounts, are stored
          encrypted, and access to them is logged.
        </p>
        <p className="mt-3">
          We keep personal data only as long as needed for the purpose it was collected for — for
          example, while an enquiry or customer relationship is active — and then delete or anonymise
          it, unless the law requires us to keep it longer.
        </p>
      </>
    ),
  },
  {
    id: "your-rights",
    title: "Your choices and rights",
    body: (
      <ul className="list-disc space-y-2 pl-5">
        <li>
          <strong>Stop WhatsApp messages:</strong> reply <strong>STOP</strong> or tap the stop button in
          our message. We will not message you again unless you contact us.
        </li>
        <li>
          <strong>Access, correct or delete</strong> your data, or <strong>withdraw consent</strong>: email {mail}.
        </li>
        <li>
          <strong>Delete your data:</strong> follow the steps on our{" "}
          <Link className="text-brand-600 hover:underline" href="/data-deletion">Data Deletion</Link> page.
        </li>
        <li>
          <strong>Cookies:</strong> you can block or delete cookies in your browser settings.
        </li>
        <li>
          If you are in India you have the rights given by the Digital Personal Data Protection Act,
          2023, including grievance redressal; if you are in the UK or EU you have rights under the
          GDPR. For school platform data, contact your school first — we will help them respond.
        </li>
      </ul>
    ),
  },
  {
    id: "children",
    title: "Children",
    body: (
      <p>
        Our website forms and social accounts are meant for adults — school staff and parents. Data
        about students on the {site.name} platform is provided and controlled by their school, with the
        consent the law requires. If you believe a child has sent us personal data directly, contact
        us and we will delete it.
      </p>
    ),
  },
  {
    id: "changes-contact",
    title: "Changes and contact",
    body: (
      <>
        <p>
          We may update this policy; the date at the top shows the latest version, and we will
          announce material changes on this website.
        </p>
        <p className="mt-3">
          Questions, requests or complaints — including to our Grievance Officer — can be sent to{" "}
          <strong>{site.company}</strong> at {mail} or on WhatsApp at {site.phone}. We aim to reply
          within 30 days.
        </p>
      </>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      intro={
        <p>
          This policy explains what personal data {site.company} collects for {site.name}, including
          through Facebook, Instagram and WhatsApp, how we use and share it, and how you can have it
          deleted.
        </p>
      }
      sections={sections}
    />
  );
}
