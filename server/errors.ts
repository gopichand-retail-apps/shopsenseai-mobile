import type { ErrorCode, SaveRejection } from "../shared/contracts.ts"

export class ApiFailure extends Error {
  constructor(publicStatus: number, publicCode: ErrorCode) {
    super(publicCode)
    this.status = publicStatus
    this.code = publicCode
  }

  readonly status: number
  readonly code: ErrorCode
}

export class CatalogRejection extends ApiFailure {
  constructor(code: SaveRejection) {
    super(code === "missing" ? 404 : 409, code)
  }
}
