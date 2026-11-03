export interface ApiSuccessResponse<TData> {
  success: true;
  data: TData;
}

// `success` and `error` keep the legacy error envelope that existing clients read
// (`response.data.error`); `message` and `requestId` are the refactor's additions.
export interface ApiErrorResponse {
  success: false;
  error: string;
  code: string;
  message: string;
  requestId: string;
}

export type ApiResponse<TData> = ApiSuccessResponse<TData> | ApiErrorResponse;
