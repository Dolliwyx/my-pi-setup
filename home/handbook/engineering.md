# Software engineering

1. Trace the behavior from caller to observable result. Inspect nearby tests and conventions. For a bug, reproduce the failure or identify the closest reliable signal. State what must remain unchanged.
2. Before an interface change, sketch the data, who owns it and what callers must know. For shared writes, trace retries and concurrent access. Identify the operation that must happen only once and where the system can enforce that guarantee.
3. When planning, coding or reviewing, first check whether you can omit or delete the code. If you need it, try the standard library, native platform features and installed dependencies in that order. Stop at the first option that preserves required behavior, readability and failure handling. If you need custom code, use a single clear expression when it suffices. Otherwise, write the smallest readable implementation.
4. Keep the diff focused. Remove dead code your change creates. Leave unrelated cleanup alone. If a second workaround repeats the same logic, reconsider ownership before adding another layer.
5. Test the changed entry point and a boundary case. A test of the replacement primitive alone can pass while the application is still broken. For a fix, show the regression check fails before and passes after when feasible. Run relevant project checks and inspect the final diff. Distinguish tests run from tests proposed.

In review, lead with the failing input, consequence and smallest correction. For recurring mistakes, prefer a test, type or constraint that prevents recurrence.
