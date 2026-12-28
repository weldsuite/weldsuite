/**
 * Projects Application Types
 * Project management and task tracking
 */

// The `Projects.X` dot-access pattern below is consumed across many files
// outside this module's scope (app/weldflow, components/weldflow); converting
// away from a namespace would require updating every call site.
// eslint-disable-next-line @typescript-eslint/no-namespace
export namespace Projects {
  /**
   * Project
   */
  /**
   * Task
   */
  /**
   * Milestone
   */
  /**
   * Sprint/Iteration
   */
  /**
   * Epic
   */
  /**
   * Board (Kanban/Scrum)
   */
  /**
   * Time Entry
   */
  /**
   * Team
   */
  /**
   * Risk
   */
  /**
   * Resource
   */
  // ==========================================
  // Supporting Types
  // ==========================================

  // ==========================================
  // Enums
  // ==========================================

  /**
   * Project Member
   */
  /**
   * Current user's permissions in a project
   */
  /**
   * Project File
   */
  /**
   * Project Message
   */
  /**
   * Workload
   */
  export interface WorkloadTask {
    id: string;
    /** Workspace-wide sequential number, displayed as the bare number. */
    number?: number | null;
    /** Project-prefixed task key, e.g. `WEB-12`. */
    key?: string | null;
    title: string;
    startDate?: string;
    dueDate?: string;
    estimatedHours?: number;
    projectName?: string;
  }

  export interface TeamMemberWorkload {
    userId: string;
    name: string;
    avatar?: string;
    role?: string;
    capacity?: number; // weekly capacity in hours
    tasks?: WorkloadTask[];
  }

  export interface WorkloadOverview {
    startDate: Date;
    endDate: Date;
    totalCapacity: number;
    totalAllocated: number;
    utilization: number;
    overallocatedCount: number;
    teamMembers: TeamMemberWorkload[];
    /** Open tasks nobody on these projects carries. Absent on the per-project endpoint. */
    unassigned?: { tasks: WorkloadTask[] };
  }

  /**
   * Project Task (from API)
   */
  export interface ProjectTask {
    id: string;
    workspaceId: string;
    createdAt: string;
    updatedAt: string;
    deletedAt?: string;
    projectId: string;
    sprintId?: string;
    milestoneId?: string;
    parentTaskId?: string;
    /** The epic or feature the item belongs to (EU and self-hosted only; ADR FLOW-023). */
    epicId?: string | null;
    /** The release the item ships in (EU and self-hosted only). */
    releaseId?: string | null;
    title: string;
    description?: string;
    key?: string;
    /**
     * Workspace-wide sequential number, displayed as the bare number.
     * Server-assigned on create; null on pre-backfill rows.
     */
    number?: number | null;
    status: string;
    priority: string;
    progress: number;
    type?: string;
    category?: string;
    tags?: string[];
    labels?: string[];
    assigneeId?: string;
    assigneeIds?: string[];
    reporterId?: string;
    watchers?: string[];
    startDate?: string;
    dueDate?: string;
    completedDate?: string;
    estimatedHours?: number;
    actualHours?: number;
    storyPoints?: number;
    dependsOn?: string[];
    blocks?: string[];
    position: number;
    boardPosition?: number;
    acceptanceCriteria?: string;
    resolution?: string;
    isBillable: boolean;
    project?: { id: string; name: string; key?: string };
    sprint?: { id: string; name: string; status: string };
    milestone?: { id: string; name: string; status: string };
    assignee?: { id: string; name: string; email: string; avatar?: string };
    assignees?: { id: string; name: string; email: string; avatar?: string }[];
    reporter?: { id: string; name: string; email: string; avatar?: string };
  }
}