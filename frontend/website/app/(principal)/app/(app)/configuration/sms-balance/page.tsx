"use client";

import { ChannelUsagePage } from "@principal/components/ChannelUsagePage";

export default function SmsBalancePage() {
  return <ChannelUsagePage channel="sms" title="SMS Usage" sendHref="/communication/student" />;
}
