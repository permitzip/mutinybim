// Array.isArray narrows readonly inputs to any[], losing the declared row type.
// Check only the container. Unknown rows still need validation.
export const isReadonlyArray: (value: unknown) => value is readonly unknown[] = Array.isArray;
