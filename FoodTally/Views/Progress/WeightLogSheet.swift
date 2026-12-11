import SwiftUI
import SwiftData

struct WeightLogSheet: View {
    let currentKilograms: Double?
    let allowsDateChange: Bool

    @Environment(\.dismiss) private var dismiss
    @Environment(\.modelContext) private var modelContext
    @AppStorage(SettingsKey.weightUnit) private var unit: WeightUnit = .pounds

    @State private var date: Date
    @State private var weightText = ""

    init(day: Date, currentKilograms: Double?, allowsDateChange: Bool = false) {
        self.currentKilograms = currentKilograms
        self.allowsDateChange = allowsDateChange
        _date = State(initialValue: day)
    }

    private var weight: Double? {
        guard let value = parseDecimal(weightText), value > 0, value < 1500 else { return nil }
        return value
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if allowsDateChange {
                        DatePicker("Date", selection: $date, in: ...Date.now, displayedComponents: .date)
                    } else {
                        LabeledContent("Date", value: date.dayTitle)
                    }
                    HStack {
                        TextField("Weight", text: $weightText)
                            .keyboardType(.decimalPad)
                            .font(.title2)
                        Text(unit.symbol)
                            .foregroundStyle(.secondary)
                    }
                } footer: {
                    Text("One weigh-in per day. Logging again on the same day replaces it.")
                }
            }
            .navigationTitle(currentKilograms == nil ? "Log Weight" : "Update Weight")
            .navigationBarTitleDisplayMode(.inline)
            .keyboardDoneButton()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { save() }
                        .disabled(weight == nil)
                }
            }
            .onAppear {
                if weightText.isEmpty, let currentKilograms {
                    weightText = unit.fromKilograms(currentKilograms).plainString(maxFraction: 1)
                }
            }
        }
        .presentationDetents([.medium])
    }

    private func save() {
        guard let weight else { return }
        WeightEntry.upsert(day: date, kilograms: unit.toKilograms(weight), in: modelContext)
        dismiss()
    }
}
