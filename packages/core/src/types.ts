export const APPLICATION_STATUSES = [
  "收藏",
  "待投递",
  "已投递",
  "简历筛选",
  "测评/笔试",
  "一面",
  "二面",
  "三面/终面",
  "HR 面",
  "Offer",
  "已拒绝",
  "已放弃"
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export type RecruitmentType = "校招" | "社招" | "实习" | "其他";
export type SourceSite = "nowcoder" | "boss" | "company" | "generic";
export type SyncStatus = "local" | "pending" | "syncing" | "synced" | "failed";

export interface JobApplication {
  id: string;
  company: string;
  role: string;
  city?: string;
  recruitmentType?: RecruitmentType;
  channel?: string;
  jobUrl: string;
  status: ApplicationStatus;
  appliedAt?: string;
  statusUpdatedAt: string;
  salary?: string;
  notes?: string;
  tags: string[];
  source: {
    site: SourceSite;
    capturedAt: string;
    parserVersion: string;
  };
  sync: {
    status: SyncStatus;
    remoteRecordId?: string;
    taskId?: string;
    contentVersion: number;
    lastSyncedAt?: string;
    lastError?: string;
  };
  createdAt: string;
  updatedAt: string;
}

export type JobApplicationInput = Partial<JobApplication> &
  Pick<JobApplication, "company" | "role" | "jobUrl">;
