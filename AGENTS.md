# Dashboard conventions

- For every new or modified dashboard action, display success, error and warning messages through the existing dashboard snackbar. Use `useSnackbar()` from `@/context/SnackbarContext` and call `showMessage(...)`. Avoid duplicate inline notices and browser alerts for the same feedback.
- For action confirmations and text prompts, use the dashboard snackbar’s confirmAction or promptAction. Preserve browser-managed beforeunload protection for unsaved work.
