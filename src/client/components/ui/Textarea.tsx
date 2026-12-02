import { forwardRef, useId, type TextareaHTMLAttributes } from 'react';
import { Field, describedBy } from './Field';

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  hint?: string;
  error?: string;
  fieldClassName?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { label, hint, error, required, id, className, fieldClassName, rows = 4, ...rest },
  ref,
) {
  const autoId = useId();
  const textareaId = id ?? autoId;

  return (
    <Field id={textareaId} label={label} required={required} hint={hint} error={error} className={fieldClassName}>
      <textarea
        ref={ref}
        id={textareaId}
        rows={rows}
        className={['field__control', 'field__control--textarea', className].filter(Boolean).join(' ')}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(textareaId, error, hint)}
        {...rest}
      />
    </Field>
  );
});
