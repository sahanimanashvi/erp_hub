import { OfficeFrame } from "@staff/components/shell/OfficeFrame";

// School office: the office modules a designation gives this employee, shown
// inside the staff portal (lib/office-frame.ts). `children` is the empty page.
export default function OfficeLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <OfficeFrame />
      {children}
    </>
  );
}
