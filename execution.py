import matplotlib.pyplot as plt
import pandas as pd

# 1. Dataset Setup
data = {
    'TC_Num': list(range(1, 11)),
    'Scenario': [
        "Toril District Hall to Roxas",
        "Ateneo de Davao Univ to Abreeza Mall",
        "CityMall Northtown to Ateneo de Davao",
        "Ateneo to CityGate Buhangin",
        "Ateneo to SM Lanang",
        "Vista Mall to Roxas Avenue",
        "Savemore Bangkal to Ateneo Matina",
        "City College of Davao to S&R",
        "Jollibee Puan to SM Ecoland",
        "Japanese Tunnel to S&R"
    ],
    'CSA_Exec_Time': [58.53, 55.73, 64.79, 65.48, 48.38, 51.89, 57.71, 68.59, 49.14, 66.11],
    'RAPTOR_Exec_Time': [8.23, 13.84, 1.24, 9.04, 9.69, 5.99, 3.98, 6.91, 2.88, 8.88]
}

df = pd.DataFrame(data)

# 2. Figure Setup
fig, ax = plt.subplots(figsize=(14, 6.5), layout="constrained")

# 3. Plot Lines
ax.plot(
    df['TC_Num'], 
    df['CSA_Exec_Time'], 
    marker='o', 
    linewidth=2.5, 
    markersize=7, 
    label='CSA Execution Time (ms)', 
    color='#1f77b4'
)

ax.plot(
    df['TC_Num'], 
    df['RAPTOR_Exec_Time'], 
    marker='s', 
    linewidth=2.5, 
    markersize=7, 
    label='RAPTOR Execution Time (ms)', 
    color='#d95f02'
)

# 4. Data Annotations
for i, txt in enumerate(df['CSA_Exec_Time']):
    ax.annotate(f"{txt:.2f}", (df['TC_Num'][i], df['CSA_Exec_Time'][i]), 
                textcoords="offset points", xytext=(0, 8), ha='center', fontsize=8.5, color='#1f77b4', fontweight='bold')

for i, txt in enumerate(df['RAPTOR_Exec_Time']):
    ax.annotate(f"{txt:.2f}", (df['TC_Num'][i], df['RAPTOR_Exec_Time'][i]), 
                textcoords="offset points", xytext=(0, -14), ha='center', fontsize=8.5, color='#d95f02', fontweight='bold')

# 5. Formatting & Layout Adjustments
ax.set_ylabel('Execution Time (ms)', fontsize=12, fontweight='bold')
ax.set_xlabel('Test Case Scenario', fontsize=12, fontweight='bold')
ax.set_title('Execution Time Comparison of CSA and RAPTOR', fontsize=14, fontweight='bold', pad=15)

# Expand Y-axis limits so legend has top padding clear of CSA peak values
ax.set_ylim(-5, 82)

xticklabels = [f"TC{row['TC_Num']}: {row['Scenario']}" for _, row in df.iterrows()]
ax.set_xticks(df['TC_Num'])
ax.set_xticklabels(xticklabels, rotation=35, ha='right', fontsize=9.5)

# Place legend in top-center as two horizontal columns
ax.legend(fontsize=10.5, loc='upper center', ncol=2, frameon=True)
ax.grid(True, linestyle='--', alpha=0.5)

# Save high-res image and display
plt.savefig('execution_time_comparison.png', dpi=300)
plt.show()