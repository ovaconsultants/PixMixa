import React from "react";
import { Range } from "./Tools";

export function CaptionEditor({ layer, update, apply, cancel, busy }) {
  return (
    <div className="assistantReview captionEditor">
      <label>
        Text on photo
        <input
          autoFocus
          maxLength={160}
          placeholder="Type your message"
          value={layer.text}
          onChange={(e) => update({ text: e.target.value })}
        />
      </label>
      <div className="wrap">
        <select
          aria-label="Text font"
          value={layer.font}
          onChange={(e) => update({ font: e.target.value })}
        >
          {["Arial", "Georgia", "Verdana", "Courier New", "Impact"].map(
            (name) => (
              <option key={name}>{name}</option>
            ),
          )}
        </select>
        <input
          type="color"
          aria-label="Text color"
          value={layer.color}
          onChange={(e) => update({ color: e.target.value })}
        />
      </div>
      <Range
        label="Text size"
        value={layer.size}
        min={1}
        max={20}
        set={(size) => update({ size })}
      />
      <div className="wrap">
        {["Top", "Middle", "Bottom"].map((name, i) => {
          const y = [12, 50, 88][i];
          return (
            <button
              key={name}
              aria-pressed={layer.x === 50 && layer.y === y}
              onClick={() => update({ x: 50, y })}
            >
              {name}
            </button>
          );
        })}
      </div>
      <small>
        Tap anywhere on the photo to place the text. You can edit it later in
        Layers.
      </small>
      <div className="wrap">
        <button onClick={cancel}>Cancel</button>
        <button
          className="assistantPrimary"
          disabled={!layer.text.trim() || busy}
          onClick={apply}
        >
          Apply changes
        </button>
      </div>
    </div>
  );
}
