import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface PickProps<T extends string> {
  id?: string;
  label?: string;
  value: T | '';
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  placeholder?: string;
  className?: string;
}

/** Drop-down list of fixed values. */
export default function Pick<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
  placeholder,
  className = 'w-full',
}: PickProps<T>) {
  return (
    // The list reports an empty value when its options change with the selection
    <Select value={value} onValueChange={(v) => v && onChange(v as T)}>
      <SelectTrigger id={id} className={className} aria-label={label}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
