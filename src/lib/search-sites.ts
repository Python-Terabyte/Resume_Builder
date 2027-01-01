/**
 * The sites people can pick in Username Search, in groups. Names must be maigret's own
 * (maigret/maigret/resources/data.json); a test checks that each exists and is enabled.
 * Groups that would reveal sensitive things about a person (dating, adult, health, religion) are
 * left out on purpose.
 */
export const SITE_GROUPS: { name: string; sites: string[] }[] = [
  { name: 'Social and personal', sites: ['Facebook', 'Instagram', 'Threads', 'Twitter', 'TikTok', 'Snapchat', 'Bluesky', 'Reddit', 'Pinterest', 'Tumblr', 'VK', 'OK', 'Weibo', 'Myspace'] },
  { name: 'Messaging and communities', sites: ['Telegram', 'Discord', 'Slack', 'Quora', 'Disqus', 'Fandom', 'mastodon.social'] },
  { name: 'Work and business', sites: ['LinkedIn', 'Xing', 'About.me', 'linktr.ee', 'Upwork', 'Fiverr', 'Freelancer.com', 'Calendly', 'ProductHunt', 'Trello', 'Gumroad', 'SlideShare', 'Issuu'] },
  { name: 'Coding and tech', sites: ['GitHub', 'GitLab', 'BitBucket', 'StackOverflow', 'NPM', 'Codepen', 'DEV Community', 'HackerNews', 'HuggingFace', 'Kaggle', 'LeetCode', 'SourceForge', 'Docker Hub'] },
  { name: 'Photos, art and design', sites: ['Flickr', '500px', 'Behance', 'Dribbble', 'DeviantART', 'Artstation', 'Figma', 'Imgur', 'Pexels', 'Giphy'] },
  { name: 'Video and streaming', sites: ['YouTube', 'Twitch', 'Vimeo', 'DailyMotion', 'Kick'] },
  { name: 'Music', sites: ['Spotify', 'SoundCloud', 'Bandcamp', 'MixCloud', 'last.fm', 'ReverbNation', 'Discogs', 'Genius'] },
  { name: 'Gaming', sites: ['Steam', 'Roblox', 'Xbox Gamertag', 'Itch.io', 'Nexus Mods', 'Chess', 'Lichess', 'Speedrun.com'] },
  { name: 'Writing and blogs', sites: ['Medium', 'Substack', 'WordPress', 'Blogger', 'LiveJournal', 'HubPages', 'Wattpad', 'GoodReads'] },
  { name: 'Learning and research', sites: ['Wikipedia', 'Academia.edu', 'Duolingo', 'W3Schools', 'Geeksfor Geeks', 'Instructables'] },
  { name: 'Shopping and money', sites: ['Amazon', 'Ebay', 'Paypal', 'Patreon', 'BuyMeACoffee', 'kofi', 'Kickstarter', 'Gofundme', 'TradingView'] },
  { name: 'Travel and sport', sites: ['TripAdvisor', 'Yelp', 'Couchsurfing', 'OpenStreetMap', 'Strava'] },
]

export const SEARCH_SITES: ReadonlySet<string> = new Set(SITE_GROUPS.flatMap((g) => g.sites))
