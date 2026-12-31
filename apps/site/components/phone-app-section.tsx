"use client";

import Link from "next/link";
import { MotionConfig, motion } from "framer-motion";
import { SiApple, SiAndroid } from "react-icons/si";
import { button, SectionHeader, Wide } from "@/components/landing";
import { ScrollReveal } from "@/components/scroll-reveal";
import { TockitEmbed } from "@/components/tockit-embed";
import { PHONE_APP_MOCKUP } from "@/lib/tockit";

const PHONES = [
  { name: "iPhone", Icon: SiApple },
  { name: "Android phone", Icon: SiAndroid },
];

/** "Watch on your phone": the animated phone-app mockup beside the (still upcoming) phone platforms. */
export function PhoneAppSection() {
  return (
    <Wide className="mt-16 grid grid-cols-1 items-center gap-10 lg:mt-28 lg:grid-cols-2 lg:gap-16">
      <div>
        <ScrollReveal>
          <SectionHeader
            label="Mobile"
            title="Watch on your phone."
            titleCh={10}
            description="The same channels and the same guide, sized for your pocket. Native iPhone and Android apps are on the way."
            className="mb-8"
          />
        </ScrollReveal>
        <div className="mb-8 grid max-w-xs grid-cols-2 gap-2.5">
          {PHONES.map((p) => (
            <div
              key={p.name}
              className="relative flex aspect-square flex-col items-center justify-center gap-3 rounded-xl border bg-fd-secondary p-3 text-center"
            >
              <span className="absolute top-2 right-2 rounded-full bg-fd-muted-foreground/20 px-1.5 py-0.5 text-[9px] font-semibold tracking-wide text-fd-muted-foreground uppercase">
                Soon
              </span>
              <p.Icon className="size-9 shrink-0 text-landing-foreground" />
              <span className="text-xs font-medium text-landing-foreground sm:text-sm">{p.name}</span>
            </div>
          ))}
        </div>
        <Link href="/docs/downloads" className={button("secondary", "text-sm")}>
          All downloads
        </Link>
      </div>

      <MotionConfig reducedMotion="user">
        <motion.div
          className="relative isolate mx-auto w-full max-w-[440px]"
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.6, ease: "easeOut" }}
        >
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-[-15%] top-[10%] bottom-[10%] -z-10 rounded-full bg-brand/20 blur-3xl"
          />
          <TockitEmbed {...PHONE_APP_MOCKUP} />
        </motion.div>
      </MotionConfig>
    </Wide>
  );
}
