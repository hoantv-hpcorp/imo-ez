import type { Locale } from "./messages";
import { formatPaperTitle, formatPoints, topicLabel } from "./paper-types";
import { studyTimeZone } from "./study-day";

type Paper = {
  competitionCode: string;
  grade: number;
  round: string | null;
  title: string | null;
  number: number | null;
};

/** The inputs `imo_private.email_delivery_input` returns for each kind of email. */
export type EmailInput = { locale: Locale; to: string } & (
  | { kind: "INVITATION"; familyLabel: string }
  | { kind: "SUBMISSION"; attemptId: string; learner: string; paper: Paper }
  | {
    kind: "WEEKLY";
    cutoffAt: string;
    learners: { nickname: string; topics: string[]; papers: (Paper & { points: string; maxPoints: string })[] }[];
  }
);

export type EmailContent = { subject: string; text: string; html: string };

const brand = "IMO thật dễ";

const vi = {
  invitationSubject: (family: string) => `${family} mời bạn vào gia đình trên ${brand}`,
  invitationBody: (family: string) => `${family} mời bạn tham gia gia đình trên ${brand}.`,
  invitationHelp: "Đăng nhập bằng đúng địa chỉ email này để xem lời mời. Lời mời có hiệu lực trong 7 ngày.",
  invitationAction: "Đăng nhập để xem lời mời",
  submissionSubject: (learner: string) => `${learner} vừa nộp bài`,
  submissionBody: (learner: string, paper: string) => `${learner} vừa nộp bài “${paper}”.`,
  submissionHelp: "Bài đang chờ bố mẹ xem lại.",
  submissionAction: "Xem lại bài làm",
  weeklySubject: (date: string) => `Tóm tắt học tập tuần đến ${date}`,
  weeklyBody: (date: string) => `7 ngày qua, tính đến 18:00 Chủ Nhật ${date} (giờ Việt Nam):`,
  weeklyPapers: (count: number) => `${count} đề đã nộp`,
  weeklyNoPapers: "Chưa nộp đề nào trong tuần này.",
  weeklyTopics: (topics: string) => `Chủ đề cần luyện: ${topics}`,
  weeklyAction: "Xem chi tiết",
  settingsHelp: "Bạn có thể tắt email này trong Gia đình & cài đặt.",
};

const en: typeof vi = {
  invitationSubject: (family) => `${family} invited you to their family on ${brand}`,
  invitationBody: (family) => `${family} invited you to join their family on ${brand}.`,
  invitationHelp: "Sign in with this email address to see the invitation. It is valid for 7 days.",
  invitationAction: "Sign in to see the invitation",
  submissionSubject: (learner) => `${learner} submitted a paper`,
  submissionBody: (learner, paper) => `${learner} submitted “${paper}”.`,
  submissionHelp: "It is waiting for your review.",
  submissionAction: "Review the paper",
  weeklySubject: (date) => `Learning summary for the week to ${date}`,
  weeklyBody: (date) => `The seven days up to 18:00 on Sunday ${date} (Viet Nam time):`,
  weeklyPapers: (count) => `${count} ${count === 1 ? "paper" : "papers"} submitted`,
  weeklyNoPapers: "No papers submitted this week.",
  weeklyTopics: (topics) => `Topics to practise: ${topics}`,
  weeklyAction: "See details",
  settingsHelp: "You can turn this email off in Family & settings.",
};

const messages: Record<Locale, typeof vi> = { vi, en };

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

type Block = { paragraph: string } | { heading: string; lines: string[] };

function blockText(block: Block) {
  return "paragraph" in block ? block.paragraph : [block.heading, ...block.lines.map((line) => `- ${line}`)].join("\n");
}

function blockHtml(block: Block) {
  if ("paragraph" in block) return `<p>${escapeHtml(block.paragraph)}</p>`;
  const items = block.lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("");
  return `<h2 style="font-size:16px;margin:20px 0 6px">${escapeHtml(block.heading)}</h2><ul style="margin:0;padding-left:20px">${items}</ul>`;
}

function compose(subject: string, blocks: Block[], action: { label: string; url: string }, footer?: string): EmailContent {
  const text = [...blocks.map(blockText), `${action.label}: ${action.url}`, ...(footer ? [footer] : [])].join("\n\n");
  const button = "background:#2f8f5b;color:#ffffff;padding:12px 18px;border-radius:12px;text-decoration:none;display:inline-block";
  const html = [
    `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1d2b24;max-width:560px">`,
    ...blocks.map(blockHtml),
    `<p style="margin-top:24px"><a href="${escapeHtml(action.url)}" style="${button}">${escapeHtml(action.label)}</a></p>`,
    ...(footer ? [`<p style="font-size:12.5px;color:#6b776f">${escapeHtml(footer)}</p>`] : []),
    `</div>`,
  ].join("");
  return { subject, text, html };
}

/** Render one email. The result depends only on the arguments, so a retry sends the same message. */
export function renderEmail(input: EmailInput, origin: string): EmailContent {
  const { locale } = input;
  const m = messages[locale] ?? vi;

  if (input.kind === "INVITATION") {
    return compose(m.invitationSubject(input.familyLabel),
      [{ paragraph: m.invitationBody(input.familyLabel) }, { paragraph: m.invitationHelp }],
      { label: m.invitationAction, url: `${origin}/login` });
  }

  if (input.kind === "SUBMISSION") {
    const paper = formatPaperTitle(input.paper, locale);
    return compose(m.submissionSubject(input.learner),
      [{ paragraph: m.submissionBody(input.learner, paper) }, { paragraph: m.submissionHelp }],
      { label: m.submissionAction, url: `${origin}/parent/review/${input.attemptId}` }, m.settingsHelp);
  }

  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "numeric", year: "numeric", timeZone: studyTimeZone })
    .format(new Date(input.cutoffAt));
  const learners = input.learners.map((learner): Block => {
    if (!learner.papers.length) return { heading: learner.nickname, lines: [m.weeklyNoPapers] };
    const scores = learner.papers.map((paper) =>
      `${formatPaperTitle(paper, locale)}: ${formatPoints(paper.points)}/${formatPoints(paper.maxPoints)}`);
    const topics = learner.topics.map((topic) => topicLabel(topic, locale)).join(", ");
    return {
      heading: learner.nickname,
      lines: [m.weeklyPapers(learner.papers.length), ...scores, ...(topics ? [m.weeklyTopics(topics)] : [])],
    };
  });
  return compose(m.weeklySubject(date), [{ paragraph: m.weeklyBody(date) }, ...learners],
    { label: m.weeklyAction, url: `${origin}/family` }, m.settingsHelp);
}
