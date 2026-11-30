"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useRef, type ReactNode } from "react";

gsap.registerPlugin(useGSAP, ScrollTrigger);

/**
 * GSAP choreography for the landing page. The page stays a server component;
 * this wrapper animates elements by data attribute:
 *
 *  - [data-hero-item]      staggered intro on load
 *  - [data-hero-word]      per-word headline reveal
 *  - [data-hero-line]      gradient line rises in as one unit (keeps the gradient continuous)
 *  - [data-hero-underline] hand-drawn underline stroke draws itself
 *  - [data-reveal]         fade/rise when scrolled into view
 *  - [data-stagger]        children ([data-stagger] > *) cascade in on scroll
 *  - [data-tilt]           3D tilt that follows scroll position
 *  - [data-packet]         dots flowing along the gateway diagram
 *  - [data-spotlight]      cursor-following glow (CSS vars --mx / --my)
 *
 * Everything is skipped under prefers-reduced-motion, and gsap.from() means
 * content is fully visible without JavaScript. Reveals animate opacity only
 * (never visibility), so off-screen content stays in the accessibility tree
 * and findable with Ctrl+F before it has been scrolled to.
 */
export function LandingMotion({ children }: { children: ReactNode }) {
  const scope = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();

      mm.add("(prefers-reduced-motion: no-preference)", () => {
        // Every tween states its end values explicitly (fromTo). gsap.from() reads the
        // *current* computed style as its target, which is wrong mid-CSS-transition
        // (e.g. buttons with transition-all) and leaves elements stuck invisible.
        const shown = { opacity: 1, x: 0, y: 0, yPercent: 0, rotate: 0, scale: 1 };

        // Hero intro.
        const intro = gsap.timeline({ defaults: { ease: "power3.out" } });
        intro
          .fromTo("[data-hero-item='badge']", { y: 12, opacity: 0 }, { ...shown, duration: 0.6 })
          .fromTo(
            "[data-hero-word]",
            { yPercent: 110, rotate: 4, opacity: 0 },
            { ...shown, duration: 0.9, stagger: 0.06 },
            "-=0.3",
          )
          .fromTo("[data-hero-line]", { yPercent: 105, opacity: 0 }, { ...shown, duration: 1 }, "-=0.6")
          .fromTo(
            "[data-hero-underline]",
            { scaleX: 0, transformOrigin: "0% 50%" },
            { scaleX: 1, duration: 1.1, ease: "power2.inOut" },
            "-=0.45",
          )
          .fromTo("[data-hero-item='copy']", { y: 16, opacity: 0 }, { ...shown, duration: 0.7 }, "-=0.9")
          // Animate the wrapper, not the buttons: they carry their own CSS transitions.
          .fromTo("[data-hero-item='cta']", { y: 14, opacity: 0 }, { ...shown, duration: 0.6 }, "-=0.45")
          .fromTo(
            "[data-hero-item='meta'] > *",
            { y: 8, opacity: 0 },
            { ...shown, duration: 0.5, stagger: 0.06 },
            "-=0.35",
          )
          .fromTo(
            "[data-hero-item='preview']",
            { y: 60, opacity: 0, scale: 0.96 },
            { ...shown, duration: 1.1 },
            "-=0.6",
          );

        // Single-element reveals.
        gsap.utils.toArray<HTMLElement>("[data-reveal]").forEach((el) => {
          gsap.fromTo(
            el,
            { y: 32, opacity: 0 },
            {
              ...shown,
              duration: 0.9,
              ease: "power3.out",
              clearProps: "transform,opacity",
              scrollTrigger: { trigger: el, start: "top 88%", once: true },
            },
          );
        });

        // Grids whose children cascade in. clearProps hands transform back to CSS
        // so the spotlight cards' :hover lift works afterwards.
        gsap.utils.toArray<HTMLElement>("[data-stagger]").forEach((el) => {
          gsap.fromTo(
            el.children,
            { y: 36, opacity: 0, scale: 0.97 },
            {
              ...shown,
              duration: 0.75,
              ease: "power3.out",
              stagger: { each: 0.08, from: "start" },
              clearProps: "transform,opacity",
              scrollTrigger: { trigger: el, start: "top 85%", once: true },
            },
          );
        });

        // Product preview tilts flat as it scrolls into place.
        gsap.utils.toArray<HTMLElement>("[data-tilt]").forEach((el) => {
          gsap.fromTo(
            el,
            { rotateX: 14, transformPerspective: 1400, transformOrigin: "50% 0%" },
            {
              rotateX: 0,
              ease: "none",
              scrollTrigger: { trigger: el, start: "top 95%", end: "top 35%", scrub: 0.6 },
            },
          );
        });

        // Packets flowing through the gateway diagram.
        gsap.utils.toArray<HTMLElement>("[data-packet]").forEach((el, i) => {
          gsap.fromTo(
            el,
            { left: "0%", opacity: 0 },
            {
              keyframes: [
                { opacity: 1, duration: 0.15 },
                { left: "100%", duration: 1.2, ease: "power1.inOut" },
                { opacity: 0, duration: 0.15 },
              ],
              repeat: -1,
              repeatDelay: 0.6,
              delay: i * 0.45,
            },
          );
        });

        // Gateway box glow pulse.
        gsap.to("[data-gateway-glow]", {
          opacity: 0.9,
          duration: 1.6,
          ease: "sine.inOut",
          yoyo: true,
          repeat: -1,
        });

        // Ambient blobs drift slowly.
        gsap.utils.toArray<HTMLElement>("[data-blob]").forEach((el, i) => {
          gsap.to(el, {
            xPercent: i % 2 ? -18 : 18,
            yPercent: i % 2 ? 12 : -14,
            scale: 1.15,
            duration: 9 + i * 2,
            ease: "sine.inOut",
            yoyo: true,
            repeat: -1,
          });
        });
      });

      // Spotlight hover runs regardless of motion preference (no movement, just light).
      const root = scope.current;
      if (!root) return;
      const onMove = (event: PointerEvent) => {
        const card = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-spotlight]");
        if (!card) return;
        const rect = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${event.clientX - rect.left}px`);
        card.style.setProperty("--my", `${event.clientY - rect.top}px`);
      };
      root.addEventListener("pointermove", onMove, { passive: true });
      return () => root.removeEventListener("pointermove", onMove);
    },
    { scope },
  );

  return <div ref={scope}>{children}</div>;
}
