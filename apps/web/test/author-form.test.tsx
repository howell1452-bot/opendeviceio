/** @vitest-environment jsdom */

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

afterEach(() => cleanup());
import { validate } from "@opendeviceio/sdk";
import { OdioAuthor } from "../app/author/OdioAuthor";

function source(): Record<string, unknown> {
  const pre = screen.getByTestId("odio-source");
  return JSON.parse(pre.textContent ?? "") as Record<string, unknown>;
}

describe("OdioAuthor form", () => {
  it("authors count, channels, poleCount, pinout, a custom pin, bidirectional, and power", () => {
    render(<OdioAuthor />);

    fireEvent.change(screen.getByLabelText("Manufacturer *"), { target: { value: "Acme" } });
    fireEvent.change(screen.getByLabelText("Model *"), { target: { value: "Form-1" } });
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "COM" } });
    fireEvent.change(screen.getByLabelText("Direction"), { target: { value: "bidirectional" } });
    fireEvent.change(screen.getByLabelText("Identical connectors"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Pinout"), { target: { value: "rs232-3" } });
    fireEvent.change(screen.getByLabelText("Signal 1 domain"), { target: { value: "control" } });
    fireEvent.change(screen.getByLabelText("Signal 1 transport"), { target: { value: "rs-232" } });
    fireEvent.change(screen.getByLabelText("Channels"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Pole 1 label"), { target: { value: "XMIT" } });

    fireEvent.click(screen.getByRole("button", { name: "+ Add power input" }));
    fireEvent.change(screen.getByLabelText("Power connector"), { target: { value: "iec-c14" } });
    fireEvent.change(screen.getByLabelText("Frequency"), { target: { value: "50/60" } });
    fireEvent.change(screen.getByLabelText("Typical watts"), { target: { value: "12" } });
    fireEvent.change(screen.getByLabelText("Max watts"), { target: { value: "20" } });

    const built = source();
    const port = (built.ports as Record<string, unknown>[])[0];
    expect(port.direction).toBe("bidirectional");
    expect(port.count).toBe(2);
    expect(port.poleCount).toBe(3);
    expect(port.pinout).toBe("rs232-3");
    expect(port.poles).toEqual([
      { pole: 1, function: "tx", label: "XMIT" },
      { pole: 2, function: "rx", label: "RX" },
      { pole: 3, function: "gnd", label: "GND" }
    ]);
    expect(port.signals).toEqual([{ domain: "control", transport: "rs-232", channels: 1 }]);
    expect(built.power).toEqual({
      inputs: [{ type: "ac", connector: "iec-c14", frequencyHz: "50/60" }],
      consumptionWatts: { typical: 12, max: 20 }
    });

    const result = validate(built);
    expect(result.valid).toBe(true);
    expect(result.warnings).toHaveLength(1);
    expect(screen.getByText(/These pins override/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Download .odio" }) as HTMLButtonElement).disabled).toBe(
      false
    );
  });

  it("does not show the manufacturer publish button while signed out", () => {
    render(<OdioAuthor />);
    expect(screen.queryByRole("button", { name: /Publish as manufacturer-verified/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeTruthy();
  });

  it("keeps the manufacturer publish button gated on a valid document and a matching brand", () => {
    render(<OdioAuthor signedIn brands={["Acme"]} />);
    const publish = screen.getByRole("button", { name: "Publish as manufacturer-verified" }) as HTMLButtonElement;
    expect(publish.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Manufacturer *"), { target: { value: "Other Co" } });
    fireEvent.change(screen.getByLabelText("Model *"), { target: { value: "X" } });
    expect(publish.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Manufacturer *"), { target: { value: "Acme" } });
    expect(
      (screen.getByRole("button", { name: "Publish as manufacturer-verified" }) as HTMLButtonElement)
        .disabled
    ).toBe(false);
  });
});
