import { AgentErrorType } from './signals';
import { ErrorCodes, type ErrorCode } from '@shared/errors';

export const AGENT_ERROR_CODE: Record<AgentErrorType, ErrorCode> = {
  [AgentErrorType.AGENTIC_DETECTION_TIMEOUT]:
    ErrorCodes.AgenticDetectionTimeout,
  [AgentErrorType.MCP_MISSING]: ErrorCodes.AgentMcpMissing,
  [AgentErrorType.RESOURCE_MISSING]: ErrorCodes.AgentResourceMissing,
  [AgentErrorType.RATE_LIMIT]: ErrorCodes.AgentRateLimit,
  [AgentErrorType.API_ERROR]: ErrorCodes.AgentApiError,
  [AgentErrorType.YARA_VIOLATION]: ErrorCodes.AgentYaraViolation,
  [AgentErrorType.DECISION_CAP]: ErrorCodes.AgentDecisionCap,
  [AgentErrorType.ABORT]: ErrorCodes.AgentAbort,
  [AgentErrorType.NO_PROGRESS]: ErrorCodes.AgentNoProgress,
  [AgentErrorType.INVALID_STRUCTURED_OUTPUT]:
    ErrorCodes.AgentInvalidStructuredOutput,
  [AgentErrorType.INCOMPLETE_TASKS]: ErrorCodes.AgentIncompleteTasks,
};
