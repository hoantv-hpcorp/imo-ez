"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { messages, type Locale, type Messages } from "@/lib/messages";
import { mutate } from "@/lib/client-api";
import type { LearnerSummary } from "@/lib/learner-input";

export type Learner = {
  id: string;
  name: string;
  grade: number;
  avatar: string;
  tone: "sun" | "sky" | "leaf";
  progress?: { studyDays: number; stars: number };
};

const sampleLearners: Learner[] = [
  { id: "na", name: "Na", grade: 2, avatar: "🦊", tone: "sun", progress: { studyDays: 5, stars: 128 } },
  { id: "bin", name: "Bin", grade: 4, avatar: "🐢", tone: "sky", progress: { studyDays: 0, stars: 42 } },
];

export type FamilyNotices = { promoted: boolean; transferOffered: boolean };
export type ParentAccount = { email: string; displayName?: string; role: "ADMIN" | "MEMBER" };

const PreviewContext = createContext<{
  locale: Locale;
  m: Messages;
  learners: Learner[];
  live: boolean;
  account?: ParentAccount;
  notices: FamilyNotices;
  addLearner: (name: string, grade: number, key: string) => Promise<void>;
  editLearner: (id: string, name: string, grade: number) => Promise<void>;
} | null>(null);

const looks = { fox: ["🦊", "sun"], turtle: ["🐢", "sky"], seedling: ["🌱", "leaf"] } as const;

function profile(summary: LearnerSummary): Learner {
  const id = summary.avatarId;
  const [avatar, tone] = id && Object.hasOwn(looks, id) ? looks[id as keyof typeof looks] : looks.seedling;
  return { id: summary.id, name: summary.nickname, grade: summary.grade, avatar, tone };
}

export function PreviewProvider({ locale, children, profiles, account, notices = { promoted: false, transferOffered: false } }: {
  locale: Locale; children: ReactNode; profiles?: LearnerSummary[]; account?: ParentAccount; notices?: FamilyNotices;
}) {
  const [learners, setLearners] = useState(() => profiles ? profiles.map(profile) : sampleLearners);
  const live = profiles !== undefined;

  async function addLearner(name: string, grade: number, key: string) {
    const learner = live
      ? profile(await mutate<LearnerSummary>("/api/learners", { nickname: name, grade }, { key }))
      : profile({ id: crypto.randomUUID(), nickname: name, grade, avatarId: null });
    setLearners((current) => current.some(({ id }) => id === learner.id) ? current : [...current, learner]);
  }

  async function editLearner(id: string, name: string, grade: number) {
    const changed = profile(await mutate<LearnerSummary>("/api/learners/" + id, { nickname: name, grade }, { method: "PATCH" }));
    setLearners((current) => current.map((learner) => learner.id === id ? changed : learner));
  }

  return (
    <PreviewContext.Provider value={{ locale, m: messages[locale], learners, live, account, notices, addLearner, editLearner }}>
      {children}
    </PreviewContext.Provider>
  );
}

export function usePreview() {
  const preview = useContext(PreviewContext);
  if (!preview) throw new Error("Preview components require PreviewProvider.");
  return preview;
}
