import { useId } from 'react';
import { Field, FieldLabel, FieldLegend, FieldSet } from './ui/field';
import { NativeSelect, NativeSelectOption } from './ui/native-select';
import { RadioGroup, RadioGroupItem } from './ui/radio-group';

type Choice<Value extends string> = { value: Value; label: string };

export function SingleChoiceField<Value extends string>({
  label, value, options, onChange, disabled,
}: {
  label: string;
  value: Value;
  options: readonly Choice<Value>[];
  onChange: (value: Value) => void;
  disabled?: boolean;
}) {
  const id = useId();
  if (options.length > 3) {
    return <Field className="min-w-0">
      <FieldLabel htmlFor={id} className="max-w-full [overflow-wrap:anywhere]">{label}</FieldLabel>
      <NativeSelect id={id} value={value} disabled={disabled} className="max-w-full"
        onChange={event => onChange(options[event.currentTarget.selectedIndex].value)}>
        {options.map(option => <NativeSelectOption key={option.value} value={option.value}>{option.label}</NativeSelectOption>)}
      </NativeSelect>
    </Field>;
  }
  return <FieldSet className="min-w-0">
    <FieldLegend id={id} variant="label" className="max-w-full [overflow-wrap:anywhere]">{label}</FieldLegend>
    <RadioGroup aria-labelledby={id} value={value} onValueChange={onChange} disabled={disabled}>
      {options.map((option, index) => <FieldLabel key={option.value} htmlFor={`${id}-${index}`}>
        <Field orientation="horizontal" className="justify-between">
          <span className="min-w-0 [overflow-wrap:anywhere]">{option.label}</span>
          <RadioGroupItem id={`${id}-${index}`} value={option.value} />
        </Field>
      </FieldLabel>)}
    </RadioGroup>
  </FieldSet>;
}
