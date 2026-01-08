import pandas as pd

df = pd.read_excel(r'C:/Users/sbril/Downloads/Binance-Spot Trade History-202601081638.xlsx')
df = df.sort_values('Date(UTC)')

print('=== RAW DATA CHECK ===')
print(f'First trade date: {df["Date(UTC)"].min()}')
print(f'Last trade date: {df["Date(UTC)"].max()}')

print('\n=== ALL PAIRS DETAILED ===')

total_pnl = 0
trade_results = []

for pair in df['Pair'].unique():
    pair_df = df[df['Pair'] == pair].sort_values('Date(UTC)')

    buys = pair_df[pair_df['Type'] == 'BUY']
    sells = pair_df[pair_df['Type'] == 'SELL']

    buy_total = buys['Total'].sum()
    sell_total = sells['Total'].sum()
    buy_amount = buys['Amount'].sum()
    sell_amount = sells['Amount'].sum()

    if buy_amount > 0 and sell_amount > 0:
        closed_amount = min(buy_amount, sell_amount)

        avg_buy = buy_total / buy_amount
        avg_sell = sell_total / sell_amount

        pnl = (avg_sell - avg_buy) * closed_amount
        pnl_pct = (avg_sell - avg_buy) / avg_buy * 100

        open_amount = buy_amount - sell_amount
        open_value = open_amount * avg_buy if open_amount > 0 else 0

        trade_results.append({
            'pair': pair,
            'buy_total': buy_total,
            'sell_total': sell_total,
            'pnl': pnl,
            'pnl_pct': pnl_pct,
            'open_position': open_amount,
            'open_value': open_value
        })

        total_pnl += pnl

        status = 'LOSS' if pnl < 0 else 'WIN'
        print(f'{pair:15}: BUY ${buy_total:8.2f} | SELL ${sell_total:8.2f} | PnL: ${pnl:+7.2f} ({pnl_pct:+6.2f}%) [{status}]')

print(f'\n=== SUMMARY ===')
print(f'Total PnL from closed trades: ${total_pnl:.2f}')

# Check for positions that were only bought but never sold (or vice versa)
print('\n=== CHECKING FOR UNMATCHED TRADES ===')
for pair in df['Pair'].unique():
    pair_df = df[df['Pair'] == pair]
    buys = pair_df[pair_df['Type'] == 'BUY']
    sells = pair_df[pair_df['Type'] == 'SELL']

    if len(buys) > 0 and len(sells) == 0:
        print(f'{pair}: Only BUYS, no sells - ${buys["Total"].sum():.2f} stuck')
    elif len(sells) > 0 and len(buys) == 0:
        print(f'{pair}: Only SELLS, no buys - sold ${sells["Total"].sum():.2f} (from previous holdings)')

# Calculations
total_spent = df[df['Type'] == 'BUY']['Total'].sum()
total_received = df[df['Type'] == 'SELL']['Total'].sum()

print(f'\n=== CASH FLOW ===')
print(f'Total spent on BUYS: ${total_spent:.2f}')
print(f'Total received from SELLS: ${total_received:.2f}')
print(f'Net cash flow: ${total_received - total_spent:.2f}')

print(f'\n=== IMPORTANT ===')
print(f'If you started with $X and now have $37:')
print(f'Your actual loss = $X - $37')
print(f'')
print(f'What was your starting balance approximately?')

# Count wins/losses properly
wins = sum(1 for t in trade_results if t['pnl'] > 0)
losses = sum(1 for t in trade_results if t['pnl'] < 0)
print(f'\nWins: {wins}, Losses: {losses}')
print(f'Win rate: {wins/(wins+losses)*100:.1f}%')
