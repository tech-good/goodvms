"use client";

import type { FormState } from "@/access/define";
import { Checkbox, Field, Form, GroupError, Hidden, TextArea } from "./form";

type Action = (state: FormState, data: FormData) => Promise<FormState>;

export type RoleLabels = {
  name: string;
  description: string;
  capacity: string;
  skills: string;
  save: string;
  remove: string;
  working: string;
};

/** EVT-2: one role's name, description, places and helpful skills. */
export function RoleFields({ labels, skillTags, role }: { labels: RoleLabels; skillTags: string[]; role?: { name: string; description: string; capacity: number; skills: string[] } }) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
        <Field name="name" label={labels.name} required defaultValue={role?.name} />
        <Field name="capacity" type="number" inputMode="numeric" label={labels.capacity} required defaultValue={role ? String(role.capacity) : "5"} />
      </div>
      <TextArea name="description" label={labels.description} rows={2} defaultValue={role?.description} />
      {skillTags.length ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="font-medium">{labels.skills}</legend>
          <GroupError name="skills" />
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {skillTags.map((tag) => (
              <Checkbox key={tag} name="skills" value={tag} label={tag} defaultChecked={role?.skills.includes(tag)} inGroup />
            ))}
          </div>
        </fieldset>
      ) : null}
    </>
  );
}

export function RoleEditor({
  eventId,
  role,
  skillTags,
  labels,
  save,
  remove,
}: {
  eventId: string;
  role: { id: string; name: string; description: string; capacity: number; skills: string[]; taken: number };
  skillTags: string[];
  labels: RoleLabels;
  save: Action;
  remove: Action;
}) {
  return (
    <div className="flex flex-col gap-3">
      <Form action={save} submit={labels.save} pendingLabel={labels.working}>
        <Hidden name="eventId" value={eventId} />
        <Hidden name="roleId" value={role.id} />
        <RoleFields labels={labels} skillTags={skillTags} role={role} />
      </Form>
      {role.taken === 0 ? (
        <Form action={remove} submit={labels.remove} pendingLabel={labels.working} danger subtle>
          <Hidden name="eventId" value={eventId} />
          <Hidden name="roleId" value={role.id} />
        </Form>
      ) : null}
    </div>
  );
}

export function AddRole({ eventId, skillTags, labels, add, submit }: { eventId: string; skillTags: string[]; labels: RoleLabels; add: Action; submit: string }) {
  return (
    <Form action={add} submit={submit} pendingLabel={labels.working}>
      <Hidden name="eventId" value={eventId} />
      <RoleFields labels={labels} skillTags={skillTags} />
    </Form>
  );
}
