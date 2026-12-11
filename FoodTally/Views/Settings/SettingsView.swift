import SwiftUI
import SwiftData

struct SettingsView: View {
    @AppStorage(SettingsKey.dailyCalorieGoal) private var goal = 2000
    @AppStorage(SettingsKey.trackWeight) private var trackWeight = true
    @AppStorage(SettingsKey.weightUnit) private var weightUnit: WeightUnit = .pounds
    @AppStorage(SettingsKey.onlineSearchEnabled) private var onlineSearchEnabled = true
    @AppStorage(SettingsKey.usdaAPIKey) private var apiKey = ""

    private var appVersion: String {
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0"
        let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
        return "\(version) (\(build))"
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Daily goal") {
                    Stepper(value: $goal, in: 800...6000, step: 50) {
                        LabeledContent("Calories", value: "\(goal.formatted()) kcal")
                    }
                }

                Section {
                    Toggle("Track my weight", isOn: $trackWeight)
                    if trackWeight {
                        Picker("Units", selection: $weightUnit) {
                            ForEach(WeightUnit.allCases) { Text($0.label).tag($0) }
                        }
                    }
                } header: {
                    Text("Weight")
                } footer: {
                    Text("Optional. When on, you can log a weight each day and see it next to your calorie intake on the Progress tab.")
                }

                Section {
                    Toggle("Search USDA database online", isOn: $onlineSearchEnabled)
                    if onlineSearchEnabled {
                        TextField("API key (optional)", text: $apiKey)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .font(.body.monospaced())
                        Link("Get a free API key", destination: URL(string: "https://api.data.gov/signup/")!)
                    }
                } header: {
                    Text("Food database")
                } footer: {
                    Text("Without a key, FoodTally uses USDA's shared demo key, which allows about 30 online searches an hour. A free personal key allows 1,000 an hour. The built-in list of common foods always works offline.")
                }

                Section("Your data") {
                    NavigationLink("Export as CSV") { ExportView() }
                }

                Section {
                    LabeledContent("Version", value: appVersion)
                } header: {
                    Text("About")
                } footer: {
                    Text("Nutrition values are averages and estimates. Food data from USDA FoodData Central. FoodTally is not medical advice.")
                }
            }
            .navigationTitle("Settings")
        }
    }
}

private struct ExportView: View {
    @Query(sort: \FoodEntry.timestamp) private var entries: [FoodEntry]
    @Query(sort: \WeightEntry.date) private var weights: [WeightEntry]
    @AppStorage(SettingsKey.weightUnit) private var unit: WeightUnit = .pounds

    @State private var files: [ExportFile] = []
    @State private var errorMessage: String?

    struct ExportFile: Identifiable {
        let title: String
        let url: URL
        var id: URL { url }
    }

    var body: some View {
        List {
            Section {
                ForEach(files) { file in
                    ShareLink(item: file.url) {
                        Label(file.title, systemImage: "square.and.arrow.up")
                    }
                }
                if let errorMessage {
                    Text(errorMessage)
                        .foregroundStyle(.red)
                }
            } footer: {
                Text("CSV files open in Numbers, Excel, or Google Sheets.")
            }
        }
        .navigationTitle("Export")
        .task { buildFiles() }
    }

    private func buildFiles() {
        do {
            files = [
                ExportFile(
                    title: "Daily totals (\(DailyTotal.group(entries).count) days)",
                    url: try CSVExporter.write(
                        CSVExporter.dailyTotals(entries, weights: weights, unit: unit),
                        named: "FoodTally-daily-totals.csv"
                    )
                ),
                ExportFile(
                    title: "Food log (\(entries.count) entries)",
                    url: try CSVExporter.write(CSVExporter.foodLog(entries), named: "FoodTally-food-log.csv")
                ),
                ExportFile(
                    title: "Weight log (\(weights.count) weigh-ins)",
                    url: try CSVExporter.write(CSVExporter.weights(weights, unit: unit), named: "FoodTally-weights.csv")
                ),
            ]
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
