type User = { firstName: string, lastName: string }

class Labels {
  constructor(private prefix: string) {}

  fullName(user: User) {
    return `${user.firstName} ${user.lastName}`
  }

  label(user: User) {
    return this.prefix + this.fullName(user)
  }
}
