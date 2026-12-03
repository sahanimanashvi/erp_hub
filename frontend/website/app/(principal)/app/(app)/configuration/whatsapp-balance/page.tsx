"use client";

import { ChannelUsagePage } from "@principal/components/ChannelUsagePage";

export default function WhatsappBalancePage() {
  return <ChannelUsagePage channel="whatsapp" title="WhatsApp Usage" sendHref="/communication/whatsapp" />;
}
