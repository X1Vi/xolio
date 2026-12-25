import { APICallError, LoadAPIKeyError } from '@ai-sdk/provider';
import { StreamProviderError } from 'ai';

const CONTEXT_LENGTH_PATTERN =
  /context[ _-]?length|context_length_exceeded|maximum context|too many tokens|reduce the length|prompt is too long|input is too long|exceeds? the (?:maximum|context)|token limit/i;

const QUOTA_PATTERN = /quota|billing|insufficient[ _-]?(?:balance|quota|funds)|credits?/i;

const CONTEXT_LENGTH_MESSAGE =
  "The prompt is too long for this model's context window. Shorten the passages or use fewer sources, then try again.";

function errorDetail(error: unknown): string {
  if (!(error instanceof Error)) {
    return '';
  }
  const body = (error as { readonly responseBody?: unknown }).responseBody;
  return typeof body === 'string' ? `${error.message} ${body}` : error.message;
}

function messageForStatus(statusCode: number, detail = ''): string {
  if (statusCode === 400) {
    if (CONTEXT_LENGTH_PATTERN.test(detail)) {
      return CONTEXT_LENGTH_MESSAGE;
    }
    return 'The provider rejected the request (400). Check the model name, endpoint, and request size.';
  }
  if (statusCode === 401) {
    return 'Authentication failed (401). Check the API key for this provider.';
  }
  if (statusCode === 402) {
    return 'The provider reports a billing or credit problem (402). Check your plan or credits with this provider.';
  }
  if (statusCode === 403) {
    return 'Access denied (403). This key may not be allowed to use this model.';
  }
  if (statusCode === 404) {
    return 'Model not found (404). Check the model name in AI settings.';
  }
  if (statusCode === 408 || statusCode === 504) {
    return `The provider timed out (${String(statusCode)}). Try again.`;
  }
  if (statusCode === 413) {
    return 'The request is too large for the provider (413). Shorten the passages or use fewer sources.';
  }
  if (statusCode === 422) {
    if (CONTEXT_LENGTH_PATTERN.test(detail)) {
      return CONTEXT_LENGTH_MESSAGE;
    }
    return 'The provider could not process the request (422). Check the model name and endpoint settings.';
  }
  if (statusCode === 429) {
    if (QUOTA_PATTERN.test(detail)) {
      return 'Quota or billing limit reached (429). Check your plan or add credits with this provider.';
    }
    return 'Rate limited (429). Wait a moment and try again.';
  }
  if (statusCode >= 500) {
    return `Provider error (${String(statusCode)}). Try again shortly.`;
  }
  return `Provider error (${String(statusCode)}). Check your model and endpoint settings.`;
}

function isNetworkFailure(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return /failed to fetch|fetch failed|networkerror|load failed|network request failed/i.test(error.message);
}

export function describeAiError(error: unknown): string {
  if (StreamProviderError.isInstance(error)) {
    const detail = errorDetail(error);
    if (error.statusCode !== undefined) {
      return messageForStatus(error.statusCode, detail);
    }
    if (CONTEXT_LENGTH_PATTERN.test(detail)) {
      return CONTEXT_LENGTH_MESSAGE;
    }
    return 'The provider could not complete the response. Check your model and endpoint settings.';
  }

  if (APICallError.isInstance(error)) {
    const detail = errorDetail(error);
    if (error.statusCode !== undefined) {
      return messageForStatus(error.statusCode, detail);
    }
    if (CONTEXT_LENGTH_PATTERN.test(detail)) {
      return CONTEXT_LENGTH_MESSAGE;
    }
    return 'Could not reach the provider. Check your connection and endpoint settings.';
  }

  if (LoadAPIKeyError.isInstance(error)) {
    return 'Missing API key. Add one in AI settings.';
  }

  if (error instanceof Error && error.name === 'AbortError') {
    return 'Generation stopped.';
  }

  if (isNetworkFailure(error)) {
    return 'Could not reach the provider. Check your internet connection and base URL, and note that some providers block direct browser requests (CORS).';
  }

  if (error instanceof Error && error.name === 'TimeoutError') {
    return 'The provider took too long to respond. Try again, or switch to a faster model.';
  }

  return 'Something went wrong while contacting the provider.';
}
