"use client";

import { RecordsModule, type Field } from "@principal/components/RecordsModule";

const FIELDS: Field[] = [
  {
    "key": "album",
    "label": "Album Title",
    "required": true
  },
  {
    "key": "date",
    "label": "Date",
    "type": "date"
  },
  {
    "key": "category",
    "label": "Category",
    "type": "select",
    "options": [
      "Events",
      "Sports",
      "Cultural",
      "Academics",
      "Trips",
      "Other"
    ]
  },
  // The photo count was a number typed by hand that nothing counted; removed, and the
  // photo is required instead (sheet round 9, BUG-53).
  {
    // A gallery with no picture in it is a list of album names. The upload goes
    // through the school's media store, which is what refuses a PDF.
    "key": "image",
    "label": "Add Photo",
    "type": "image",
    "required": true
  }
];

export default function Page() {
  return (
    <RecordsModule filterKeys={["album"]} module="gallery" title="Gallery" addLabel="New Album" fields={FIELDS} columns={["album", "image", "category", "date"]} />
  );
}
