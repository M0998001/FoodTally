import Foundation
import SwiftUI
import UIKit

extension Date {
    var startOfDay: Date { Calendar.current.startOfDay(for: self) }

    func adding(days: Int) -> Date {
        Calendar.current.date(byAdding: .day, value: days, to: self) ?? self
    }

    /// The time to stamp on food logged for `day`: right now if it's today, otherwise noon that day.
    static func logTimestamp(for day: Date) -> Date {
        if Calendar.current.isDateInToday(day) { return .now }
        return Calendar.current.date(bySettingHour: 12, minute: 0, second: 0, of: day) ?? day
    }

    /// "Today", "Yesterday", or e.g. "Tue, Dec 8".
    var dayTitle: String {
        let calendar = Calendar.current
        if calendar.isDateInToday(self) { return "Today" }
        if calendar.isDateInYesterday(self) { return "Yesterday" }
        return formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
    }
}

extension Double {
    /// Whole-number calories with grouping, e.g. "1,850".
    var kcalString: String { Int(rounded()).formatted() }

    /// Display amount with up to `maxFraction` decimals, e.g. "12.5".
    func amountString(maxFraction: Int = 1) -> String {
        formatted(.number.precision(.fractionLength(0...maxFraction)))
    }

    /// Plain number for editable text fields (no grouping separators).
    func plainString(maxFraction: Int = 2) -> String {
        formatted(.number.grouping(.never).precision(.fractionLength(0...maxFraction)))
    }

    /// e.g. "+1.2" or "-0.8"
    func signedString(fraction: Int = 1) -> String {
        formatted(.number.precision(.fractionLength(fraction)).sign(strategy: .always()))
    }
}

/// Parses a number typed by the user, accepting either "." or "," as the decimal separator.
func parseDecimal(_ text: String) -> Double? {
    let cleaned = text
        .trimmingCharacters(in: .whitespacesAndNewlines)
        .replacingOccurrences(of: ",", with: ".")
    guard !cleaned.isEmpty, let value = Double(cleaned), value.isFinite else { return nil }
    return value
}

extension View {
    /// Adds a "Done" button above number keyboards, which have no return key.
    func keyboardDoneButton() -> some View {
        toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") {
                    UIApplication.shared.sendAction(
                        #selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil
                    )
                }
            }
        }
    }
}
