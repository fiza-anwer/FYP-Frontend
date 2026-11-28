import { useState } from "react";
import Input from "./input/InputField";
import Label from "./Label";
import { tenantApi } from "../../api/client";

const URDU_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/u;

type ProductTitleFieldProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
};

export default function ProductTitleField({
  label,
  value,
  onChange,
  placeholder,
}: ProductTitleFieldProps) {
  const [suggestion, setSuggestion] = useState("");
  const [suggesting, setSuggesting] = useState(false);
  const [error, setError] = useState("");
  const containsUrdu = URDU_SCRIPT.test(value);

  const requestSuggestion = async () => {
    const sourceTitle = value.trim();
    if (!sourceTitle) return;
    setError("");
    setSuggestion("");
    setSuggesting(true);
    try {
      const result = await tenantApi.suggestEnglishProductName(sourceTitle);
      setSuggestion(result.title);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not suggest an English name.");
    } finally {
      setSuggesting(false);
    }
  };

  return (
    <div>
      <Label>{label}</Label>
      <Input
        value={value}
        onChange={(event) => {
          setSuggestion("");
          setError("");
          onChange(event.target.value);
        }}
        placeholder={placeholder}
        className="mt-1.5"
        disabled={suggesting}
      />
      {containsUrdu && (
        <div className="mt-2">
          {!suggestion ? (
            <button
              type="button"
              onClick={requestSuggestion}
              disabled={suggesting || !value.trim()}
              className="text-sm font-medium text-brand-600 hover:text-brand-700 disabled:opacity-60 dark:text-brand-400"
            >
              {suggesting ? "Suggesting English name…" : "Suggest English name"}
            </button>
          ) : (
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 dark:border-blue-900 dark:bg-blue-950/30">
              <p className="text-sm text-gray-700 dark:text-gray-300">
                Suggested English name: <strong>{suggestion}</strong>
              </p>
              <div className="mt-2 flex gap-3">
                <button
                  type="button"
                  onClick={() => {
                    onChange(suggestion);
                    setSuggestion("");
                  }}
                  className="text-sm font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400"
                >
                  Use this name
                </button>
                <button
                  type="button"
                  onClick={() => setSuggestion("")}
                  className="text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
                >
                  Keep Urdu name
                </button>
              </div>
            </div>
          )}
          {error && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{error}</p>}
        </div>
      )}
    </div>
  );
}
