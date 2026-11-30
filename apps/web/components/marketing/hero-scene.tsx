"use client";

import { useEffect, useRef } from "react";

/**
 * Decorative three.js backdrop for the hero: a slowly rotating constellation of
 * "app" nodes, each wired to a central gateway core, with pulses travelling
 * inward along the links. Purely visual (aria-hidden), and built to stay cheap:
 * three.js is code-split, rendering pauses offscreen / in background tabs,
 * DPR is capped, and prefers-reduced-motion renders a single still frame.
 */

const NODE_COUNT = 46;
const PULSE_COUNT = 14;
const RADIUS = 2.6;

/** Resolve any CSS color (incl. oklch tokens) to sRGB 0..1 via a 1px canvas. */
function cssVarToRgb(name: string, fallback: [number, number, number]): [number, number, number] {
  try {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    if (!value) return fallback;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return fallback;
    ctx.fillStyle = value;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return [r / 255, g / 255, b / 255];
  } catch {
    return fallback;
  }
}

/** Points spread evenly over a sphere (Fibonacci lattice) with a little jitter. */
function fibonacciSphere(count: number, radius: number): number[] {
  const out: number[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    const theta = golden * i;
    const jitter = radius * (0.82 + ((i * 7919) % 100) / 100 * 0.3);
    out.push(Math.cos(theta) * r * jitter, y * jitter, Math.sin(theta) * r * jitter);
  }
  return out;
}

export function HeroScene({ className }: { className?: string }) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const THREE = await import("three");
      if (disposed) return;

      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      let renderer: InstanceType<typeof THREE.WebGLRenderer>;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
      } catch {
        return; // No WebGL: the static grid background remains.
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setClearColor(0x000000, 0);
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";
      renderer.domElement.style.display = "block";
      container.appendChild(renderer.domElement);

      let running = false;
      let frame = 0;
      let visible = true;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
      camera.position.set(0, 0, 8.5);

      const group = new THREE.Group();
      scene.add(group);

      // --- Materials (colors filled in by applyTheme) -------------------------
      const nodeMaterial = new THREE.PointsMaterial({
        size: 0.12,
        sizeAttenuation: true,
        transparent: true,
        opacity: 1,
        depthWrite: false,
      });
      const lineMaterial = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.34, depthWrite: false });
      const meshMaterial = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.16, depthWrite: false });
      const coreMaterial = new THREE.MeshBasicMaterial({ wireframe: true, transparent: true, opacity: 0.9 });
      const haloMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.22, depthWrite: false });
      const pulseMaterial = new THREE.PointsMaterial({
        size: 0.17,
        sizeAttenuation: true,
        transparent: true,
        opacity: 1,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const dustMaterial = new THREE.PointsMaterial({ size: 0.035, transparent: true, opacity: 0.55, depthWrite: false });

      // --- Nodes ---------------------------------------------------------------
      const nodePositions = fibonacciSphere(NODE_COUNT, RADIUS);
      const nodeGeometry = new THREE.BufferGeometry();
      nodeGeometry.setAttribute("position", new THREE.Float32BufferAttribute(nodePositions, 3));
      group.add(new THREE.Points(nodeGeometry, nodeMaterial));

      // Spokes: every node is wired to the gateway core at the origin.
      const spokes: number[] = [];
      for (let i = 0; i < NODE_COUNT; i++) {
        spokes.push(0, 0, 0, nodePositions[i * 3], nodePositions[i * 3 + 1], nodePositions[i * 3 + 2]);
      }
      const spokeGeometry = new THREE.BufferGeometry();
      spokeGeometry.setAttribute("position", new THREE.Float32BufferAttribute(spokes, 3));
      group.add(new THREE.LineSegments(spokeGeometry, lineMaterial));

      // Mesh: faint links between nearby nodes.
      const mesh: number[] = [];
      for (let i = 0; i < NODE_COUNT; i++) {
        for (let j = i + 1; j < NODE_COUNT; j++) {
          const dx = nodePositions[i * 3] - nodePositions[j * 3];
          const dy = nodePositions[i * 3 + 1] - nodePositions[j * 3 + 1];
          const dz = nodePositions[i * 3 + 2] - nodePositions[j * 3 + 2];
          if (dx * dx + dy * dy + dz * dz < 1.1) {
            mesh.push(...nodePositions.slice(i * 3, i * 3 + 3), ...nodePositions.slice(j * 3, j * 3 + 3));
          }
        }
      }
      const meshGeometry = new THREE.BufferGeometry();
      meshGeometry.setAttribute("position", new THREE.Float32BufferAttribute(mesh, 3));
      group.add(new THREE.LineSegments(meshGeometry, meshMaterial));

      // Gateway core: wireframe icosahedron with a soft halo.
      const coreGeometry = new THREE.IcosahedronGeometry(0.5, 1);
      const core = new THREE.Mesh(coreGeometry, coreMaterial);
      group.add(core);
      const haloGeometry = new THREE.SphereGeometry(0.34, 24, 24);
      group.add(new THREE.Mesh(haloGeometry, haloMaterial));

      // Pulses travel node -> core along random spokes.
      const pulseGeometry = new THREE.BufferGeometry();
      const pulsePositions = new Float32Array(PULSE_COUNT * 3);
      pulseGeometry.setAttribute("position", new THREE.BufferAttribute(pulsePositions, 3));
      group.add(new THREE.Points(pulseGeometry, pulseMaterial));
      const pulses = Array.from({ length: PULSE_COUNT }, (_, i) => ({
        node: (i * 13) % NODE_COUNT,
        t: i / PULSE_COUNT,
        speed: 0.18 + ((i * 37) % 10) / 40,
      }));

      // Ambient dust in a wider shell.
      const dust: number[] = [];
      for (let i = 0; i < 260; i++) {
        const u = Math.random() * 2 - 1;
        const phi = Math.random() * Math.PI * 2;
        const r = 3.4 + Math.random() * 3;
        const s = Math.sqrt(1 - u * u);
        dust.push(Math.cos(phi) * s * r, u * r, Math.sin(phi) * s * r);
      }
      const dustGeometry = new THREE.BufferGeometry();
      dustGeometry.setAttribute("position", new THREE.Float32BufferAttribute(dust, 3));
      const dustPoints = new THREE.Points(dustGeometry, dustMaterial);
      scene.add(dustPoints);

      // --- Theme ---------------------------------------------------------------
      const applyTheme = () => {
        const brand = cssVarToRgb("--brand", [0.33, 0.29, 0.92]);
        const fg = cssVarToRgb("--foreground", [0.1, 0.1, 0.12]);
        const info = cssVarToRgb("--chart-2", [0.2, 0.6, 0.6]);
        nodeMaterial.color.setRGB(...brand);
        lineMaterial.color.setRGB(...brand);
        meshMaterial.color.setRGB(...fg);
        coreMaterial.color.setRGB(...brand);
        haloMaterial.color.setRGB(...brand);
        pulseMaterial.color.setRGB(...info);
        dustMaterial.color.setRGB(...fg);
      };
      applyTheme();
      const themeObserver = new MutationObserver(() => {
        applyTheme();
        if (!running) renderer.render(scene, camera);
      });
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });

      // --- Sizing ----------------------------------------------------------------
      const resize = () => {
        const { clientWidth: w, clientHeight: h } = container;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        // Pull back on narrow screens so the sphere isn't cropped.
        camera.position.z = w < 640 ? 11 : 8.5;
        camera.updateProjectionMatrix();
        if (!running) renderer.render(scene, camera);
      };
      const resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(container);

      // --- Pointer parallax -------------------------------------------------------
      const pointer = { x: 0, y: 0 };
      const onPointerMove = (event: PointerEvent) => {
        pointer.x = (event.clientX / window.innerWidth) * 2 - 1;
        pointer.y = (event.clientY / window.innerHeight) * 2 - 1;
      };
      window.addEventListener("pointermove", onPointerMove, { passive: true });

      // --- Loop -------------------------------------------------------------------
      const clock = new THREE.Clock();

      const tick = () => {
        const dt = Math.min(clock.getDelta(), 0.05);
        const elapsed = clock.elapsedTime;
        group.rotation.y += dt * 0.12;
        group.rotation.x += (pointer.y * 0.25 - group.rotation.x) * 0.04;
        group.rotation.z += (-pointer.x * 0.12 - group.rotation.z) * 0.04;
        dustPoints.rotation.y -= dt * 0.02;
        core.rotation.x += dt * 0.3;
        core.rotation.y += dt * 0.45;
        const pulseScale = 1 + Math.sin(elapsed * 2.2) * 0.06;
        core.scale.setScalar(pulseScale);

        for (let i = 0; i < PULSE_COUNT; i++) {
          const p = pulses[i];
          p.t += dt * p.speed;
          if (p.t >= 1) {
            p.t = 0;
            p.node = Math.floor(Math.random() * NODE_COUNT);
          }
          const k = 1 - p.t; // from node toward the core
          pulsePositions[i * 3] = nodePositions[p.node * 3] * k;
          pulsePositions[i * 3 + 1] = nodePositions[p.node * 3 + 1] * k;
          pulsePositions[i * 3 + 2] = nodePositions[p.node * 3 + 2] * k;
        }
        pulseGeometry.attributes.position.needsUpdate = true;

        renderer.render(scene, camera);
        frame = requestAnimationFrame(tick);
      };

      const start = () => {
        if (running || reducedMotion || !visible || document.hidden) return;
        running = true;
        clock.getDelta();
        frame = requestAnimationFrame(tick);
      };
      const stop = () => {
        running = false;
        cancelAnimationFrame(frame);
      };

      const intersection = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        if (visible) start();
        else stop();
      });
      intersection.observe(container);
      const onVisibility = () => (document.hidden ? stop() : start());
      document.addEventListener("visibilitychange", onVisibility);

      resize();
      if (reducedMotion) {
        // One representative still frame.
        group.rotation.set(0.25, 0.6, 0);
        renderer.render(scene, camera);
      } else {
        start();
      }
      requestAnimationFrame(() => container.setAttribute("data-ready", "true"));

      cleanup = () => {
        stop();
        intersection.disconnect();
        resizeObserver.disconnect();
        themeObserver.disconnect();
        window.removeEventListener("pointermove", onPointerMove);
        document.removeEventListener("visibilitychange", onVisibility);
        for (const g of [nodeGeometry, spokeGeometry, meshGeometry, coreGeometry, haloGeometry, pulseGeometry, dustGeometry]) {
          g.dispose();
        }
        for (const m of [nodeMaterial, lineMaterial, meshMaterial, coreMaterial, haloMaterial, pulseMaterial, dustMaterial]) {
          m.dispose();
        }
        renderer.dispose();
        renderer.domElement.remove();
      };
    })();

    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden
      className={`opacity-0 transition-opacity duration-1000 data-[ready=true]:opacity-100 ${className ?? ""}`}
    />
  );
}
