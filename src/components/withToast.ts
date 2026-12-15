import { Clipboard, Toast, showToast } from "@raycast/api";
import { failureReport, summarizeResults, type OpResult } from "../lib/ops";
import { errorDetails, errorMessage } from "../lib/util";

/** Failure that carries its own toast action (e.g. “Copy Failures” with a detailed report). */
export class OperationFailure extends Error {
  constructor(
    message: string,
    public readonly primaryAction?: Toast.ActionOptions,
  ) {
    super(message);
    this.name = "OperationFailure";
  }
}

/** Runs `work` under an animated toast that turns into success (with the returned message) or failure. */
export async function withToast(title: string, work: (toast: Toast) => Promise<string | void>): Promise<void> {
  const toast = await showToast({ style: Toast.Style.Animated, title });
  try {
    const message = await work(toast);
    toast.style = Toast.Style.Success;
    if (message) toast.message = message;
  } catch (error) {
    toast.style = Toast.Style.Failure;
    toast.title = title;
    toast.message = errorMessage(error);
    toast.primaryAction =
      error instanceof OperationFailure && error.primaryAction
        ? error.primaryAction
        : { title: "Copy Error", onAction: () => Clipboard.copy(errorDetails(error)) };
  }
}

/** The outcome of a bulk run inside `withToast`: its counts, or an `OperationFailure` with “Copy Failures”. */
export function bulkOutcome(results: OpResult[]): string {
  const { ok, skipped, failed } = summarizeResults(results);
  if (failed.length > 0) {
    throw new OperationFailure(`${ok} ok · ${skipped} skipped · ${failed.length} failed`, {
      title: "Copy Failures",
      onAction: () => Clipboard.copy(failureReport(failed)),
    });
  }
  return `${ok} ok · ${skipped} skipped`;
}
