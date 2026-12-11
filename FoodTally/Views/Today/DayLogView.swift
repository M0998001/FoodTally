import SwiftUI
import SwiftData

/// Everything logged on one day: calorie summary, optional weight, meals, and nutrition totals.
/// Used for Today and for any past day opened from History.
struct DayLogView: View {
    let day: Date

    @Query private var entries: [FoodEntry]
    @Query private var weights: [WeightEntry]
    @Environment(\.modelContext) private var modelContext

    @AppStorage(SettingsKey.dailyCalorieGoal) private var goal = 2000
    @AppStorage(SettingsKey.trackWeight) private var trackWeight = true
    @AppStorage(SettingsKey.weightUnit) private var weightUnit: WeightUnit = .pounds

    @State private var showingAddFood = false
    @State private var showingWeightSheet = false
    @State private var editingEntry: FoodEntry?

    init(day: Date) {
        let start = day.startOfDay
        let end = start.adding(days: 1)
        self.day = start
        _entries = Query(
            filter: #Predicate<FoodEntry> { $0.timestamp >= start && $0.timestamp < end },
            sort: \FoodEntry.timestamp
        )
        _weights = Query(filter: #Predicate<WeightEntry> { $0.date >= start && $0.date < end })
    }

    private var totals: Nutrients {
        entries.reduce(Nutrients.zero) { $0 + $1.nutrients }
    }

    var body: some View {
        List {
            Section {
                CalorieSummaryCard(eaten: totals.calories, goal: Double(goal))
                MacroSummaryRow(nutrients: totals)
            } header: {
                Text(day.formatted(date: .complete, time: .omitted))
            }

            if trackWeight {
                Section { weightRow }
            }

            ForEach(Meal.allCases) { meal in
                let mealEntries = entries.filter { $0.meal == meal }
                if !mealEntries.isEmpty {
                    Section {
                        ForEach(mealEntries) { entry in
                            Button { editingEntry = entry } label: { EntryRow(entry: entry) }
                                .buttonStyle(.plain)
                        }
                        .onDelete { offsets in
                            for index in offsets { modelContext.delete(mealEntries[index]) }
                        }
                    } header: {
                        HStack {
                            Label(meal.title, systemImage: meal.symbol)
                            Spacer()
                            Text("\(mealEntries.reduce(0.0) { $0 + $1.calories }.kcalString) kcal")
                                .monospacedDigit()
                        }
                    }
                }
            }

            if entries.isEmpty {
                Section {
                    ContentUnavailableView(
                        "Nothing logged",
                        systemImage: "fork.knife",
                        description: Text("Tap + to search for a food or enter your own calories.")
                    )
                }
            } else {
                Section("Nutrition totals") {
                    NutrientRowsView(nutrients: totals)
                }
            }
        }
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { showingAddFood = true } label: {
                    Label("Add Food", systemImage: "plus")
                }
            }
        }
        .sheet(isPresented: $showingAddFood) {
            AddFoodView(day: day)
        }
        .sheet(item: $editingEntry) { entry in
            EditEntryView(entry: entry)
        }
        .sheet(isPresented: $showingWeightSheet) {
            WeightLogSheet(day: day, currentKilograms: weights.first?.kilograms)
        }
    }

    private var weightRow: some View {
        Button { showingWeightSheet = true } label: {
            HStack {
                Label("Weight", systemImage: "scalemass")
                    .foregroundStyle(.primary)
                Spacer()
                if let kilograms = weights.first?.kilograms {
                    Text("\(weightUnit.fromKilograms(kilograms).amountString()) \(weightUnit.symbol)")
                        .monospacedDigit()
                        .foregroundStyle(.secondary)
                } else {
                    Text("Log weight")
                        .foregroundStyle(.tint)
                }
            }
        }
    }
}

struct EntryRow: View {
    let entry: FoodEntry

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.name)
                    .lineLimit(2)
                Text(entry.amountDescription)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 2) {
                Text("\(entry.calories.kcalString) kcal")
                    .monospacedDigit()
                if entry.caloriesEnteredManually {
                    Text("your value")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .contentShape(Rectangle())
    }
}
