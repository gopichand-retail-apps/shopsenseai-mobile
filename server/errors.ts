import type { ErrorCode } from "../shared/contracts.ts"

export class ApiFailure extends Error {
  constructor(publicStatus: number, publicCode: ErrorCode) {
    super(publicCode)
    this.status = publicStatus
    this.code = publicCode
  }

  readonly status: number
  readonly code: ErrorCode
}
