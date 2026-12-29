/*
 * Copyright 2026 The backstage-plugin-ai-chat Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { useState, type KeyboardEvent } from 'react';
import { Button } from '@backstage/ui';
import type { JsonObject } from '@backstage/types';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import type { ChatDirectStart } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { aiChatTranslationRef } from '../translation';
import { describeError } from '../application/describeError';
import { textOf, type UiText } from '../domain/uiText';
import { cx } from './styles';

type FieldKind = 'string' | 'number' | 'integer' | 'boolean' | 'enum';

interface FormField {
  name: string;
  label: string;
  required: boolean;
  kind: FieldKind;
  enumValues?: string[];
}

function textValue(value: string | number | boolean | undefined): string {
  return typeof value === 'string' ? value : '';
}

function FieldControl(props: {
  field: FormField;
  value: string | number | boolean | undefined;
  onChange: (value: string | boolean) => void;
  onEnter: () => void;
}) {
  const { field, value, onChange, onEnter } = props;
  const handleKeyDown = (
    event: KeyboardEvent<HTMLInputElement | HTMLSelectElement>,
  ) => {
    // keyCode 229: some browsers end a composition with this Enter.
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      onEnter();
    }
  };
  if (field.kind === 'boolean') {
    return (
      <input
        type="checkbox"
        checked={value === true}
        onChange={event => onChange(event.target.checked)}
        onKeyDown={handleKeyDown}
      />
    );
  }
  if (field.kind === 'enum') {
    return (
      <select
        aria-label={field.label}
        required={field.required}
        value={textValue(value)}
        onChange={event => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
      >
        <option value="">Select</option>
        {field.enumValues?.map(option => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }
  const numeric = field.kind === 'number' || field.kind === 'integer';
  return (
    <input
      aria-label={field.label}
      required={field.required}
      type={numeric ? 'number' : 'text'}
      step={field.kind === 'integer' ? 1 : 'any'}
      value={textValue(value)}
      onChange={event => onChange(event.target.value)}
      onKeyDown={handleKeyDown}
    />
  );
}

/**
 * Fields the form can show. Object and array properties are skipped: the
 * form does not run schema code and does not invent a nested editor.
 */
export function directStartFields(schema: JsonObject): FormField[] {
  if (schema.type !== 'object') return [];
  const properties = schema.properties;
  if (
    !properties ||
    typeof properties !== 'object' ||
    Array.isArray(properties)
  ) {
    return [];
  }
  const required = Array.isArray(schema.required)
    ? schema.required.filter((name): name is string => typeof name === 'string')
    : [];
  const fields: FormField[] = [];
  for (const [name, raw] of Object.entries(properties)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const prop = raw as JsonObject;
    const title =
      typeof prop.title === 'string' && prop.title ? prop.title : name;
    const enumValues = Array.isArray(prop.enum)
      ? prop.enum.filter((value): value is string => typeof value === 'string')
      : [];
    let kind: FieldKind = 'string';
    if (enumValues.length > 0) kind = 'enum';
    else if (prop.type === 'boolean') kind = 'boolean';
    else if (prop.type === 'integer') kind = 'integer';
    else if (prop.type === 'number') kind = 'number';
    else if (prop.type === 'string' || prop.type === undefined) kind = 'string';
    else continue;
    fields.push({
      name,
      label: title,
      required: required.includes(name),
      kind,
      enumValues: kind === 'enum' ? enumValues : undefined,
    });
  }
  return fields;
}

function valueOf(
  field: FormField,
  raw: string | boolean | undefined,
): { ok: true; value?: unknown } | { ok: false } {
  if (field.kind === 'boolean') {
    return { ok: true, value: raw === true };
  }
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return field.required ? { ok: false } : { ok: true };
  if (field.kind === 'integer') {
    if (!/^-?\d+$/.test(text)) return { ok: false };
    return { ok: true, value: Number(text) };
  }
  if (field.kind === 'number') {
    const value = Number(text);
    if (!Number.isFinite(value)) return { ok: false };
    return { ok: true, value };
  }
  return { ok: true, value: text };
}

export interface DirectStartProps {
  sources: ChatDirectStart[];
  disabled?: boolean;
  onStart(sourceId: string, input: JsonObject): Promise<void>;
}

/** Buttons and forms for sources that can be started without the model. */
export function DirectStart(props: DirectStartProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const [openId, setOpenId] = useState<string>();
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [error, setError] = useState<UiText>();
  const [sending, setSending] = useState(false);
  const open = props.sources.find(source => source.sourceId === openId);

  const submit = async () => {
    if (!open) return;
    const input: JsonObject = {};
    for (const field of directStartFields(open.inputSchema)) {
      const parsed = valueOf(field, values[field.name]);
      if (!parsed.ok) {
        const { label } = field;
        setError({ say: tr => tr('directStart.required', { field: label }) });
        return;
      }
      if (parsed.value !== undefined) input[field.name] = parsed.value as never;
    }
    setError(undefined);
    setSending(true);
    try {
      await props.onStart(open.sourceId, input);
      setOpenId(undefined);
      setValues({});
    } catch (cause) {
      setError(
        cause instanceof Error
          ? describeError(cause)
          : { say: tr => tr('directStart.failed') },
      );
    } finally {
      setSending(false);
    }
  };

  if (props.sources.length === 0) return null;
  return (
    <>
      {props.sources.map(source => (
        <Button
          key={source.sourceId}
          variant="secondary"
          size="small"
          isDisabled={props.disabled || sending}
          onPress={() => {
            setError(undefined);
            setValues({});
            setOpenId(current =>
              current === source.sourceId ? undefined : source.sourceId,
            );
          }}
        >
          {source.title}
        </Button>
      ))}
      {open && (
        <div
          role="form"
          className={cx('chat-direct-start')}
          aria-label={open.title}
        >
          {directStartFields(open.inputSchema).map(field => (
            <label key={field.name} className={cx('chat-direct-start-field')}>
              <span>
                {field.label}
                {field.required ? ' *' : ''}
              </span>
              <FieldControl
                field={field}
                value={values[field.name]}
                onChange={next =>
                  setValues(current => ({ ...current, [field.name]: next }))
                }
                onEnter={() => {
                  if (!props.disabled && !sending) {
                    void submit();
                  }
                }}
              />
            </label>
          ))}
          {error ? (
            <div className={cx('chat-error')} role="alert">
              {textOf(t, error)}
            </div>
          ) : null}
          <Button
            variant="primary"
            size="small"
            type="button"
            isDisabled={props.disabled || sending}
            onPress={() => {
              void submit();
            }}
          >
            {sending ? 'Starting…' : 'Start'}
          </Button>
        </div>
      )}
    </>
  );
}

export interface AutoApproveToggleProps {
  enabled: boolean;
  disabled?: boolean;
  onChange(enabled: boolean): void;
}

/** Session switch for auto-approving eligible task dispatches. */
export function AutoApproveToggle(props: AutoApproveToggleProps) {
  return (
    <label className={cx('chat-auto-approve')}>
      <input
        type="checkbox"
        checked={props.enabled}
        disabled={props.disabled}
        onChange={event => props.onChange(event.target.checked)}
      />
      Auto-approve tasks
    </label>
  );
}
