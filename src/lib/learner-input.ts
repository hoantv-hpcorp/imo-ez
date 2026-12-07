import "server-only";

import { ApiProblem } from "./app-api";

export type LearnerSummary = { id: string; nickname: string; grade: number; avatarId: string | null };
export type LearnerInput = { nickname?: string; nicknameKey?: string; grade?: number; avatarId?: string | null };
const segmenter = new Intl.Segmenter("vi", { granularity: "grapheme" });
const avatars = ["fox", "turtle", "seedling"];

export function learnerInput(input: Record<string, unknown>, partial: boolean) {
  const fields: Record<string, string> = {};
  const result: LearnerInput = {};
  if (!partial || Object.hasOwn(input, "nickname")) {
    const nickname = typeof input.nickname === "string" ? input.nickname.trim().normalize("NFC") : "";
    if (!nickname || nickname.includes("\0")) fields.nickname = "NICKNAME_REQUIRED";
    else if (nickname.length > 256 || [...segmenter.segment(nickname)].length > 20) fields.nickname = "NICKNAME_TOO_LONG";
    else {
      result.nickname = nickname;
      result.nicknameKey = nickname.toLocaleLowerCase("vi").normalize("NFC");
    }
  }
  if (!partial || Object.hasOwn(input, "grade")) {
    const grade = input.grade;
    if (typeof grade !== "number" || !Number.isInteger(grade) || grade < 1 || grade > 5) fields.grade = "INVALID_GRADE";
    else result.grade = grade;
  }
  if (!partial || Object.hasOwn(input, "avatarId")) {
    if (input.avatarId == null) result.avatarId = null;
    else if (typeof input.avatarId === "string" && avatars.includes(input.avatarId)) result.avatarId = input.avatarId;
    else fields.avatarId = "INVALID_AVATAR";
  }
  if (Object.keys(fields).length || !Object.keys(result).length) {
    throw new ApiProblem(422, "INVALID_INPUT", { fields });
  }
  return result;
}
