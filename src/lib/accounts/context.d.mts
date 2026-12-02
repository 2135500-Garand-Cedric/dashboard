export type Actor = {
  id: number;
  role: string;
  sessionId?: string;
  name?: string | null;
  timeZone?: string | null;
  permissions: string[];
  initialized: boolean;
  accessRoleId?: number | null;
  accessRoleName?: string | null;
  accessVersion?: number;
  accessStamp?: string;
};
export function runAsActor<T>(actor: Actor, action: () => T): T;
export function currentActor(): Actor | null;
export function currentUserId(): number;
