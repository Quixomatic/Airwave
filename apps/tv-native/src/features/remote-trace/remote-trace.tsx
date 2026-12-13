import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ScrollView, Text, View } from "react-native";

import { scaled } from "@/features/guide/layout";
import { holdPanGesture, LAYER, useKeyLayer } from "@/lib/input";
import {
  edgeClickDoubles,
  getTrace,
  median,
  panGestures,
  panIntervalMs,
  startTrace,
  stopTrace,
  subscribeTrace,
  type TraceEvent,
} from "@/lib/input/remote-trace";
import { C } from "@/lib/theme";

/**
 * Remote input trace (Settings -> Device -> Remote input trace, Apple TV only). A guided set of gestures that measures the touch
 * surface of whichever remote is in hand, so touchpad swipes can be tuned from real numbers. Each step records the raw remote events
 * while it is open and shows what it measured. Play/Pause moves to the next step, Back leaves; every other button is part of the
 * recording and does nothing else. Steps marked "pan" hold react-native-tvos's pan recognizer on while they are open; the others
 * record today's stock swipe events (the pan recognizer replaces them while it is on). Swipe navigation is off on this page.
 */
type Step = { title: string; how: string; pan: boolean; measure: (trace: TraceEvent[]) => string[] };

const r = Math.round;
const fmt = (n: number) => String(r(n));

const STEPS: Step[] = [
  {
    title: "Full swipe right",
    how: "Put your thumb on the far LEFT edge of the touch surface, slide slowly all the way to the far RIGHT edge, and lift. Do it 5 times.",
    pan: true,
    measure: (t) => {
      const g = panGestures(t);
      return [
        "gestures " + g.length + " (ended " + g.filter((x) => x.ended).length + ")",
        "full width: median |x| " + fmt(median(g.map((x) => x.maxAbsX))) + " pts, each " + g.map((x) => fmt(x.maxAbsX)).join("/"),
        "drift |y| median " + fmt(median(g.map((x) => x.maxAbsY))) + ", duration median " + fmt(median(g.map((x) => x.durationMs))) + " ms",
        "pan event interval " + panIntervalMs(t).toFixed(1) + " ms",
      ];
    },
  },
  {
    title: "Full swipe down",
    how: "Put your thumb on the TOP edge, slide slowly all the way to the BOTTOM edge, and lift. Do it 5 times.",
    pan: true,
    measure: (t) => {
      const g = panGestures(t);
      return [
        "gestures " + g.length,
        "full height: median |y| " + fmt(median(g.map((x) => x.maxAbsY))) + " pts, each " + g.map((x) => fmt(x.maxAbsY)).join("/"),
        "drift |x| median " + fmt(median(g.map((x) => x.maxAbsX))),
      ];
    },
  },
  {
    title: "One-row swipes",
    how: "Do 5 short, deliberate swipes down, the way you would to move down exactly one row.",
    pan: true,
    measure: (t) => {
      const g = panGestures(t);
      return [
        "gestures " + g.length,
        "distance median " + fmt(median(g.map((x) => x.maxDist))) + " pts, each " + g.map((x) => fmt(x.maxDist)).join("/"),
        "peak speed median " + fmt(median(g.map((x) => Math.max(x.peakAbsVx, x.peakAbsVy)))) + " pts/s",
      ];
    },
  },
  {
    title: "Resting thumb (not a swipe)",
    how: "Without trying to swipe: rest your thumb on the surface and lift, pick the remote up, shift your grip. 10 times in total.",
    pan: true,
    measure: (t) => {
      const g = panGestures(t);
      const d = g.map((x) => x.maxDist);
      return ["gestures " + g.length, "drift median " + fmt(median(d)) + " pts, max " + fmt(d.length ? Math.max(...d) : 0) + " pts"];
    },
  },
  {
    title: "Fast flicks",
    how: "Flick down quickly 5 times, like flinging through a long list.",
    pan: true,
    measure: (t) => {
      const g = panGestures(t);
      const v = g.map((x) => x.peakAbsVy);
      return [
        "gestures " + g.length,
        "peak speed median " + fmt(median(v)) + " pts/s, max " + fmt(v.length ? Math.max(...v) : 0),
        "distance median " + fmt(median(g.map((x) => x.maxDist))) + " pts, duration median " + fmt(median(g.map((x) => x.durationMs))) + " ms",
      ];
    },
  },
  {
    title: "Center clicks",
    how: "Click the center 10 times, the way you normally press OK.",
    pan: true,
    measure: (t) => {
      const g = panGestures(t);
      const d = g.map((x) => x.maxDist);
      return [
        "selects " + t.filter((e) => e.type === "select" && e.action !== 0).length + ", touch gestures " + g.length,
        "thumb movement median " + fmt(median(d)) + " pts, max " + fmt(d.length ? Math.max(...d) : 0) + " pts",
      ];
    },
  },
  {
    title: "Slide to an edge, then click",
    how: "Slide your thumb from the center to the RIGHT edge and click there, 10 times. Then the same to the BOTTOM edge, 10 times.",
    pan: false,
    measure: (t) => {
      const d = edgeClickDoubles(t);
      return ["edge clicks " + d.presses + ", swipe events " + d.swipes, "doubled " + d.doubled + " (swipe vs click ms: " + d.offsetsMs.join(", ") + ")"];
    },
  },
  {
    title: "Edge clicks only",
    how: "Click each edge (up, down, left, right) 3 times without sliding.",
    pan: false,
    measure: (t) => {
      const d = edgeClickDoubles(t);
      return ["edge clicks " + d.presses + ", swipe events " + d.swipes + ", doubled " + d.doubled];
    },
  },
  {
    title: "Today's swipe events",
    how: "Do 10 normal short swipes down, with no clicks.",
    pan: false,
    measure: (t) => [
      "swipeDown events " + t.filter((e) => e.type === "swipeDown").length + ", other swipes " + t.filter((e) => e.type.startsWith("swipe") && e.type !== "swipeDown").length,
      "arrow presses " + t.filter((e) => ["up", "down", "left", "right"].includes(e.type) && e.action !== 0).length,
    ],
  },
];

export function RemoteTrace({ onExit }: { onExit: () => void }) {
  const [step, setStep] = useState(0);
  const [results, setResults] = useState<string[][]>([]);
  const trace = useSyncExternalStore(subscribeTrace, getTrace);
  const done = step >= STEPS.length;
  const cur = STEPS[step];

  useEffect(() => {
    if (!cur) return;
    startTrace();
    const release = cur.pan ? holdPanGesture() : undefined;
    return () => {
      release?.();
      stopTrace();
    };
  }, [cur]);

  const live = useMemo(() => {
    const g = panGestures(trace);
    const lastPan = [...trace].reverse().find((e) => e.type === "pan");
    return { events: trace.length, gestures: g.length, x: lastPan?.x ?? 0, y: lastPan?.y ?? 0 };
  }, [trace]);

  useKeyLayer({
    id: "remote-trace",
    priority: LAYER.MODAL + 2, // above the player's Play/Pause layer (MODAL + 1), which this page uses to advance
    swipe: false, // the touch surface is being measured here, not navigating
    onKey(e) {
      if (e.key === "back") {
        onExit();
        return true;
      }
      if (e.key === "playPause") {
        if (cur) {
          const measured = cur.measure(getTrace().filter((ev) => ev.type !== "playPause"));
          setResults((rs) => [...rs, measured]);
          if (__DEV__) console.log("[remote-trace]", JSON.stringify({ step: cur.title, measured, events: getTrace() }));
          setStep((s) => s + 1);
        } else {
          setResults([]);
          setStep(0);
        }
        return true;
      }
      return true;
    },
  });

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, flexDirection: "row", padding: 60, gap: 50 }}>
      <View style={{ flex: 1 }}>
        <Text style={scaled({ fontSize: 30, fontWeight: "800", color: C.fg })}>Remote input trace</Text>
        <Text style={scaled({ fontSize: 16, color: C.mutedFg, marginTop: 6, marginBottom: 28 })}>
          Run once per remote. Play/Pause: next step. Back: leave.
        </Text>
        {cur ? (
          <>
            <Text style={scaled({ fontSize: 15, color: C.accent, letterSpacing: 1, textTransform: "uppercase" })}>
              {"Step " + (step + 1) + " of " + STEPS.length + (cur.pan ? " · pan" : " · swipe events")}
            </Text>
            <Text style={scaled({ fontSize: 28, fontWeight: "700", color: C.fg, marginTop: 8 })}>{cur.title}</Text>
            <Text style={scaled({ fontSize: 20, color: C.fg, marginTop: 14, lineHeight: 30 })}>{cur.how}</Text>
            <Text style={scaled({ fontSize: 17, color: C.mutedFg, marginTop: 24 })}>Then press Play/Pause.</Text>
            <Text style={scaled({ fontSize: 15, color: C.subtleFg, marginTop: 30 })}>
              {"events " + live.events + " · touches " + live.gestures + (cur.pan ? " · x " + live.x + " y " + live.y : "")}
            </Text>
          </>
        ) : (
          <Text style={scaled({ fontSize: 22, color: C.fg, lineHeight: 32 })}>
            Done. Take a photo of the results, then press Play/Pause to run it again with the next remote, or Back to leave.
          </Text>
        )}
      </View>
      <ScrollView style={{ flex: 1.2 }}>
        {results.map((lines, i) => (
          <View key={i} style={{ marginBottom: 14 }}>
            <Text style={scaled({ fontSize: 16, fontWeight: "700", color: C.fg })}>{i + 1 + ". " + STEPS[i]!.title}</Text>
            {lines.map((l, j) => (
              <Text key={j} style={scaled({ fontSize: 15, color: C.mutedFg, marginTop: 2 })}>
                {l}
              </Text>
            ))}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}
